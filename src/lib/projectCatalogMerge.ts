import type { InvestmentProject } from '../types';

export interface MergeVisibleMemberProjectsInput {
  remoteProjects: InvestmentProject[];
  remoteStatuses?: Record<string, boolean> | null;
  previousProjects: InvestmentProject[];
  defaultProjects: InvestmentProject[];
}

export interface MergeVisibleMemberProjectsResult {
  projects: InvestmentProject[];
  projectStatuses: Record<string, boolean>;
}

/**
 * Hợp nhất danh sách dự án cho giao diện hội viên sao cho kể cả khi Quản trị viên
 * đang tạm đóng (isOpen = false) hoặc RLS máy chủ cũ chỉ trả về các dự án đang mở,
 * toàn bộ các thẻ gói đầu tư vẫn được giữ hiển thị rõ ràng trên giao diện người dùng
 * với trạng thái "Đang tạm đóng" thay vì bị ẩn mất.
 */
export function mergeVisibleMemberProjects({
  remoteProjects,
  remoteStatuses,
  previousProjects,
  defaultProjects,
}: MergeVisibleMemberProjectsInput): MergeVisibleMemberProjectsResult {
  const statusMap: Record<string, boolean> = remoteStatuses ? { ...remoteStatuses } : {};
  const mergedById = new Map<string, InvestmentProject>();

  const prevById = new Map<string, InvestmentProject>(
    previousProjects.map((project) => [project.id, project]),
  );
  const defaultById = new Map<string, InvestmentProject>(
    defaultProjects.map((project) => [project.id, project]),
  );

  // 1. Luôn ưu tiên dữ liệu đầy đủ mới nhất từ bảng investment_projects
  for (const project of remoteProjects) {
    const syncedOpen =
      typeof statusMap[project.id] === 'boolean'
        ? statusMap[project.id]
        : project.isOpen !== false;
    mergedById.set(project.id, {
      ...project,
      isOpen: syncedOpen,
    });
    statusMap[project.id] = syncedOpen;
  }

  // 2. Với các dự án tồn tại trong project_statuses (VD: đang tạm đóng is_open = false nên RLS cũ ẩn khỏi investment_projects),
  //    khôi phục nguyên thẻ gói đầu tư từ cache trước đó hoặc bộ dự án gốc để vẫn hiển thị thẻ ở trạng thái tạm đóng.
  const statusEntries = Object.entries(statusMap);
  for (const [projectId, isOpenFlag] of statusEntries) {
    if (mergedById.has(projectId)) continue;
    const candidate = prevById.get(projectId) ?? defaultById.get(projectId);
    if (!candidate) continue;
    mergedById.set(projectId, {
      ...candidate,
      isOpen: Boolean(isOpenFlag),
    });
  }

  // 3. Nếu máy chủ chưa trả về bản ghi dự án nào (VD: toàn bộ dự án đang tạm đóng trước khi áp migration mới),
  //    giữ lại các thẻ dự án hiện có (hoặc mặc định) ở trạng thái tương ứng để người dùng luôn thấy bảng thẻ gói đầu tư.
  if (mergedById.size === 0) {
    const fallbackPool = previousProjects.length > 0 ? previousProjects : defaultProjects;
    for (const project of fallbackPool) {
      const resolvedOpen =
        typeof statusMap[project.id] === 'boolean'
          ? statusMap[project.id]
          : remoteProjects.length === 0 && statusEntries.length > 0
            ? false
            : project.isOpen !== false;
      mergedById.set(project.id, {
        ...project,
        isOpen: resolvedOpen,
      });
      statusMap[project.id] = resolvedOpen;
    }
  } else if (statusEntries.length === 0 && remoteProjects.length > 0) {
    // Trường hợp project_statuses chưa được đồng bộ nhưng remoteProjects chỉ chứa một phần danh mục (RLS cũ lọc is_open = true):
    // giữ lại các thẻ cũ/mặc định đang ở trạng thái tạm đóng (isOpen === false) hoặc thiếu trong remoteProjects ở trạng thái đóng.
    const fallbackPool = previousProjects.length > 0 ? previousProjects : defaultProjects;
    for (const project of fallbackPool) {
      if (mergedById.has(project.id)) continue;
      mergedById.set(project.id, {
        ...project,
        isOpen: false,
      });
      statusMap[project.id] = false;
    }
  }

  const projects = Array.from(mergedById.values()).sort(
    (a, b) => (a.sortOrder ?? 999) - (b.sortOrder ?? 999),
  );

  const projectStatuses: Record<string, boolean> = {};
  for (const project of projects) {
    projectStatuses[project.id] = project.isOpen !== false;
  }

  return { projects, projectStatuses };
}
