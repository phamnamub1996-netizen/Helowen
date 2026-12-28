-- ============================================================================
-- Seed Data (Idempotent) — VinClub
-- Nguồn dữ liệu thực tế từ src/data/projects.ts & src/db/search.ts.
-- Không chứa dữ liệu người dùng giả, mật khẩu hay secret.
-- Có thể chạy lại an toàn nhiều lần bằng `supabase db reset`.
-- ============================================================================

INSERT INTO public.investment_projects (
  project_key, brand, name, location, scale_text, subtitle,
  profit_rate_label, profit_rate_num, duration_text, duration_minutes,
  min_investment, max_investment, progress_percent, is_open, sort_order
)
VALUES
  ('global-centre-hn', 'Vinhomes', 'Khu đô thị Trung tâm Thể thao Quốc tế – Vinhomes Global Centre (Hà Nội)', 'Hà Nội', 'Quy mô 9.139,2 ha', 'Hà Nội · Lợi nhuận 4,6% · Từ 50.000.000', '4,6%', 4.60, '6 phút', 6, 50000000, 5000000000, 65, TRUE, 30),
  ('global-gate-halong', 'Vinhomes', 'Vinhomes Global Gate Hạ Long / Vinhomes Hạ Long Xanh (Quảng Ninh)', 'Quảng Ninh', 'Quy mô 6.220 ha', 'Quảng Ninh · Lợi nhuận 5,2% · Từ 30.000.000', '5,2%', 5.20, '8 phút', 8, 30000000, 3000000000, 78, TRUE, 31),
  ('green-paradise-cangio', 'Vinhomes', 'Vinhomes Green Paradise Cần Giờ (TP. HCM)', 'TP. Hồ Chí Minh', 'Quy mô 2.870 ha', 'TP. Hồ Chí Minh · Lợi nhuận 6,8% · Từ 100.000.000', '6,8%', 6.80, '12 phút', 12, 100000000, 10000000000, 42, TRUE, 32),
  ('saigon-park', 'Vinhomes', 'Vinhomes Sài Gòn Park (TP. HCM)', 'TP. Hồ Chí Minh', 'Quy mô 1.080 ha', 'TP. Hồ Chí Minh · Lợi nhuận 4,2% · Từ 20.000.000', '4,2%', 4.20, '5 phút', 5, 20000000, 2000000000, 89, TRUE, 33),
  ('vf-vgreen-charging', 'VinFast', 'Hạ tầng Trạm sạc Siêu nhanh V-Green Toàn quốc', 'Toàn quốc', '150.000 cổng sạc', 'Toàn quốc · Lợi nhuận 5,0% · Từ 20.000.000', '5,0%', 5.00, '10 phút', 10, 20000000, 2000000000, 72, TRUE, 34),
  ('vf-haiphong-ev-hub', 'VinFast', 'Tổ hợp Sản xuất Pin & Xe điện Thông minh Hải Phòng', 'Hải Phòng', 'Quy mô 335 ha', 'Hải Phòng · Lợi nhuận 6,2% · Từ 50.000.000', '6,2%', 6.20, '15 phút', 15, 50000000, 5000000000, 58, TRUE, 35),
  ('vp-phuquoc-united', 'Vinpearl', 'Quần thể Nghỉ dưỡng & Giải trí Vinpearl Phú Quốc United Center', 'Phú Quốc', 'Quy mô 1.044 ha', 'Phú Quốc · Lợi nhuận 5,4% · Từ 30.000.000', '5,4%', 5.40, '9 phút', 9, 30000000, 3000000000, 81, TRUE, 36),
  ('vp-nhatrang-bay', 'Vinpearl', 'Tổ hợp Du lịch Biển & Cáp treo Đảo Hòn Tre – Vinpearl Nha Trang', 'Khánh Hòa', 'Quy mô 420 ha', 'Khánh Hòa · Lợi nhuận 4,8% · Từ 25.000.000', '4,8%', 4.80, '7 phút', 7, 25000000, 2500000000, 64, TRUE, 37),
  ('vgf-ecosystem-growth', 'Quỹ VinGroup', 'Quỹ Tăng trưởng Hệ sinh thái VinGroup (VGF-GROWTH)', 'Toàn hệ sinh thái', 'NAV 12.400 tỷ VNĐ', 'Toàn hệ sinh thái · Lợi nhuận 5,8% · Từ 20.000.000', '5,8%', 5.80, '10 phút', 10, 20000000, 5000000000, 76, TRUE, 38),
  ('vgf-green-transition', 'Quỹ VinGroup', 'Quỹ Hạ tầng & Chuyển đổi Xanh VinGroup (VGF-GREEN)', 'Hà Nội · Hải Phòng · TP.HCM', 'NAV 8.600 tỷ VNĐ', 'Hà Nội · Hải Phòng · TP.HCM · Lợi nhuận 6,5% · Từ 50.000.000', '6,5%', 6.50, '14 phút', 14, 50000000, 8000000000, 62, TRUE, 39),
  ('vgf-flexible-treasury', 'Quỹ VinGroup', 'Quỹ Bảo toàn Thanh khoản T+0 VinGroup (VGF-TREASURY)', 'Quản lý Tập trung', 'NAV 7.500 tỷ VNĐ', 'Quản lý Tập trung · Lợi nhuận 4,4% · Từ 10.000.000', '4,4%', 4.40, '5 phút', 5, 10000000, 3000000000, 88, TRUE, 40)
ON CONFLICT (project_key) DO UPDATE SET
  brand = EXCLUDED.brand,
  name = EXCLUDED.name,
  location = EXCLUDED.location,
  scale_text = EXCLUDED.scale_text,
  subtitle = EXCLUDED.subtitle,
  profit_rate_label = EXCLUDED.profit_rate_label,
  profit_rate_num = EXCLUDED.profit_rate_num,
  duration_text = EXCLUDED.duration_text,
  duration_minutes = EXCLUDED.duration_minutes,
  min_investment = EXCLUDED.min_investment,
  max_investment = EXCLUDED.max_investment,
  progress_percent = EXCLUDED.progress_percent,
  is_open = EXCLUDED.is_open,
  sort_order = EXCLUDED.sort_order,
  updated_at = NOW();

INSERT INTO public.search_catalog_items (
  item_key, category, label, subtitle, keywords, search_normalized, action, target_brand, badge, sort_order
)
VALUES
  ('feature:uu-dai', 'feature', 'Ưu đãi đặc quyền', 'Voucher & đặc quyền hội viên VinClub', 'uu dai dac quyen voucher qua tang khuyen mai chuc nang ua thich', 'uu dai dac quyen voucher & dac quyen hoi vien vinclub uu dai dac quyen voucher qua tang khuyen mai chuc nang ua thich dac quyen', 'Ưu đãi đặc quyền', NULL, 'Đặc quyền', 10),
  ('feature:vinhomes', 'feature', 'Vinhomes', 'Dự án Đại đô thị & Bất động sản cao cấp', 'vinhomes bat dong san do thi ha long can gio global centre saigon park hai van bay', 'vinhomes du an dai do thi & bat dong san cao cap vinhomes bat dong san do thi ha long can gio global centre saigon park hai van bay he sinh thai', 'Vinhomes', 'Vinhomes', 'Hệ sinh thái', 11),
  ('feature:vinpearl', 'feature', 'Vinpearl', 'Nghỉ dưỡng 5 sao Phú Quốc, Nha Trang & Mỹ Lâm', 'vinpearl nghi duong du lich phu quoc nha trang hon tre tuyen quang onsen', 'vinpearl nghi duong 5 sao phu quoc, nha trang & my lam vinpearl nghi duong du lich phu quoc nha trang hon tre tuyen quang onsen he sinh thai', 'Vinpearl', 'Vinpearl', 'Hệ sinh thái', 12),
  ('feature:vinfast', 'feature', 'VinFast', 'Hạ tầng Trạm sạc V-Green & Xe điện thông minh', 'vinfast xe dien tram sac vgreen hai phong pin robotaxi green sm', 'vinfast ha tang tram sac v-green & xe dien thong minh vinfast xe dien tram sac vgreen hai phong pin robotaxi green sm he sinh thai', 'VinFast', 'VinFast', 'Hệ sinh thái', 13),
  ('feature:cam-nang', 'feature', 'Cẩm nang', 'Đặc quyền hạng thẻ & hướng dẫn hội viên VinClub', 'cam nang dac quyen the hang the member gold platinum diamond huong dan', 'cam nang dac quyen hang the & huong dan hoi vien vinclub cam nang dac quyen the hang the member gold platinum diamond huong dan hoi vien', 'Cẩm nang', NULL, 'Hội viên', 14),
  ('feature:vong-quay', 'feature', 'Vòng quay may mắn', 'Tham gia vòng quay nhận quà mỗi ngày', 'vong quay may man qua thuong diem danh nhan qua', 'vong quay may man tham gia vong quay nhan qua moi ngay vong quay may man qua thuong diem danh nhan qua su kien', 'Vòng quay may mắn', NULL, 'Sự kiện', 15),
  ('feature:quy-vingroup', 'feature', 'Quỹ Vingroup', 'Quỹ Đầu tư Hệ sinh thái & Tăng trưởng bền vững', 'quy vingroup dau tu esg thanh khoan nav chung chi quy tich luy', 'quy vingroup quy dau tu he sinh thai & tang truong ben vung quy vingroup dau tu esg thanh khoan nav chung chi quy tich luy dau tu', 'Quỹ Vingroup', 'Quỹ Vingroup', 'Đầu tư', 16),
  ('feature:ve-chung-toi', 'feature', 'Về chúng tôi', 'Giới thiệu hệ sinh thái VinClub & Tập đoàn Vingroup', 've chung toi gioi thieu vinclub vingroup tap doan lich su', 've chung toi gioi thieu he sinh thai vinclub & tap doan vingroup ve chung toi gioi thieu vinclub vingroup tap doan lich su gioi thieu', 'Về chúng tôi', NULL, 'Giới thiệu', 17),
  ('utility:topup', 'utility', 'Nạp tiền', 'Nạp VNĐ vào tài khoản hội viên nhanh chóng', 'nap tien chuyen khoan qr ngan hang so du vi', 'nap tien nap vnd vao tai khoan hoi vien nhanh chong nap tien chuyen khoan qr ngan hang so du vi giao dich', 'Nạp tiền', NULL, 'Giao dịch', 20),
  ('utility:withdraw', 'utility', 'Rút tiền', 'Rút VNĐ về thẻ ngân hàng cá nhân liên kết', 'rut tien ngan hang the lien ket chuyen khoan ve vi', 'rut tien rut vnd ve the ngan hang ca nhan lien ket rut tien ngan hang the lien ket chuyen khoan ve vi giao dich', 'Rút tiền', NULL, 'Giao dịch', 21),
  ('utility:notifications', 'utility', 'Thông báo', 'Biến động số dư & thông báo mở vốn dự án', 'thong bao bien dong so du du an chuong bao moi', 'thong bao bien dong so du & thong bao mo von du an thong bao bien dong so du du an chuong bao moi cap nhat', 'Thông báo', NULL, 'Cập nhật', 22),
  ('utility:inbox', 'utility', 'Hộp thư', 'Hợp đồng điện tử & tin nhắn từ hệ thống VinClub', 'hop thu hom thu hop dong ky dien tu tin nhan', 'hop thu hop dong dien tu & tin nhan tu he thong vinclub hop thu hom thu hop dong ky dien tu tin nhan hoi vien', 'Hộp thư', NULL, 'Hội viên', 23),
  ('utility:cskh', 'utility', 'Trợ lý CSKH 24/7', 'Hỗ trợ nạp rút, CCCD, hợp đồng & quyền lợi hạng thẻ', 'cskh ho tro tro ly tu van chat 24/7 cham soc khach hang', 'tro ly cskh 24/7 ho tro nap rut, cccd, hop dong & quyen loi hang the cskh ho tro tro ly tu van chat 24/7 cham soc khach hang ho tro 24/7', 'CSKH', NULL, 'Hỗ trợ 24/7', 24),
  ('news:vgreen-sieu-tram-sac-83', 'news', 'V-Green khai trương 10 siêu trạm sạc, hướng tới 83 trạm', 'Công nghệ & Xe điện · Siêu trạm sạc xanh tích hợp lưu trữ BESS', 'vgreen sieu tram sac xe dien vinfast bess tet 83 tram', 'v-green khai truong 10 sieu tram sac, huong toi 83 tram cong nghe & xe dien vgreen sieu tram sac xe dien vinfast bess tet 83 tram tin tuc', 'VinFast', 'VinFast', 'Tin tức', 50),
  ('news:vinhomes-sales-gallery-hcm', 'news', 'Khai trương Vinhomes Sales Gallery 21.000 m² tại TP.HCM', 'BĐS & Nghỉ dưỡng · Green Paradise, Sài Gòn Park, Hải Vân Bay', 'vinhomes sales gallery tphcm green paradise sai gon park hai van bay', 'khai truong vinhomes sales gallery 21.000 m2 tai tp.hcm bds & nghi duong vinhomes sales gallery tphcm green paradise sai gon park hai van bay tin tuc', 'Vinhomes', 'Vinhomes', 'Tin tức', 51),
  ('news:green-sm-ha-noi-metro', 'news', 'Green SM hợp tác Hà Nội Metro kết nối di chuyển xanh', 'Công nghệ & Xe điện · Đặt xe điện liền mạch trên ứng dụng đi tàu', 'green sm ha noi metro tau dien taxi dien gsm net zero', 'green sm hop tac ha noi metro ket noi di chuyen xanh cong nghe & xe dien green sm ha noi metro tau dien taxi dien gsm net zero tin tuc', 'VinFast', 'VinFast', 'Tin tức', 52),
  ('news:vinpearl-tuyen-quang-jtown', 'news', 'Khai trương Vinpearl Tuyên Quang & khu phố J-Town', 'BĐS & Nghỉ dưỡng · Khoáng nóng chuẩn Nhật & Vin New Horizon', 'vinpearl tuyen quang jtown khoang nong onsen my lam vin new horizon', 'khai truong vinpearl tuyen quang & khu pho j-town bds & nghi duong vinpearl tuyen quang jtown khoang nong onsen my lam vin new horizon tin tuc', 'Vinpearl', 'Vinpearl', 'Tin tức', 53),
  ('news:vinfast-jawa-pos-robotaxi', 'news', 'VinFast tiên phong Robotaxi AI cấp độ 4 cùng NVIDIA', 'Công nghệ & Xe điện · Jawa Pos Awards 2026 & Autobrains', 'vinfast robotaxi ai nvidia jawa pos indonesia xe dien tu hanh', 'vinfast tien phong robotaxi ai cap do 4 cung nvidia cong nghe & xe dien vinfast robotaxi ai nvidia jawa pos indonesia xe dien tu hanh tin tuc', 'VinFast', 'VinFast', 'Tin tức', 54),
  ('news:vingroup-top-350-the-gioi', 'news', 'Vingroup vào Top 350 Công ty tốt nhất thế giới', 'Tập đoàn · Top 30 Fortune Đông Nam Á & dẫn đầu nộp ngân sách', 'vingroup top 350 the gioi fortune dong nam a ngan sach', 'vingroup vao top 350 cong ty tot nhat the gioi tap doan vingroup top 350 the gioi fortune dong nam a ngan sach tin tuc', 'Quỹ Vingroup', 'Quỹ Vingroup', 'Tin tức', 55),
  ('news:vindynamics-robot-vinspace', 'news', 'VinDynamics ra mắt robot Dyno & VinSpace hợp tác SpaceX', 'Công nghệ & Xe điện · Skild AI, ICRA & phóng vệ tinh', 'vindynamics robot dyno vinspace spacex ve tinh skild ai', 'vindynamics ra mat robot dyno & vinspace hop tac spacex cong nghe & xe dien vindynamics robot dyno vinspace spacex ve tinh skild ai tin tuc', 'Quỹ Vingroup', 'Quỹ Vingroup', 'Tin tức', 56),
  ('news:vinmec-vamim-2026', 'news', 'Vinmec mở rộng Trung tâm Phẫu thuật Robot & VAMIM 2026', 'Y tế & Cộng đồng · Đặc quyền chăm sóc sức khỏe hội viên VinClub', 'vinmec phau thuat robot vamim y te benh vien suc khoe', 'vinmec mo rong trung tam phau thuat robot & vamim 2026 y te & cong dong vinmec phau thuat robot vamim y te benh vien suc khoe tin tuc', 'Quỹ Vingroup', 'Quỹ Vingroup', 'Tin tức', 57)
ON CONFLICT (item_key) DO UPDATE SET
  category = EXCLUDED.category,
  label = EXCLUDED.label,
  subtitle = EXCLUDED.subtitle,
  keywords = EXCLUDED.keywords,
  search_normalized = EXCLUDED.search_normalized,
  action = EXCLUDED.action,
  target_brand = EXCLUDED.target_brand,
  badge = EXCLUDED.badge,
  sort_order = EXCLUDED.sort_order,
  updated_at = NOW();
