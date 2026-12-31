import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  getMobilePlatform,
  isAndroidDevice,
  isInAppBrowser,
  isIosDevice,
} from '../src/lib/pwaPush.ts';

const ROOT = process.cwd();

function readText(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function withMockNavigator(
  props: { userAgent: string; platform?: string; maxTouchPoints?: number },
  fn: () => void,
) {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      userAgent: props.userAgent,
      platform: props.platform ?? '',
      maxTouchPoints: props.maxTouchPoints ?? 0,
    },
  });
  try {
    fn();
  } finally {
    if (original) {
      Object.defineProperty(globalThis, 'navigator', original);
    } else {
      delete (globalThis as Record<string, unknown>).navigator;
    }
  }
}

test('Member and Admin PWA manifests meet Android & iPhone standalone criteria', () => {
  for (const manifestPath of [
    'public/manifest.webmanifest',
    'public/admin-manifest.webmanifest',
  ]) {
    const manifest = JSON.parse(readText(manifestPath)) as {
      id: string;
      name: string;
      short_name: string;
      start_url: string;
      scope: string;
      display: string;
      theme_color: string;
      background_color: string;
      icons: Array<{ src: string; sizes: string; type: string; purpose?: string }>;
    };

    assert.ok(manifest.id, `${manifestPath} must define id`);
    assert.ok(manifest.name, `${manifestPath} must define name`);
    assert.ok(
      manifest.short_name && manifest.short_name.length <= 12,
      `${manifestPath} short_name must be <= 12 chars`,
    );
    assert.equal(manifest.display, 'standalone', `${manifestPath} must be standalone`);
    assert.ok(manifest.start_url.startsWith('/'), `${manifestPath} start_url must be valid`);
    assert.ok(manifest.scope.startsWith('/'), `${manifestPath} scope must be valid`);
    assert.ok(manifest.theme_color, `${manifestPath} must define theme_color`);
    assert.ok(manifest.background_color, `${manifestPath} must define background_color`);

    const any192 = manifest.icons.find(
      (i) => i.sizes === '192x192' && i.type === 'image/png' && (i.purpose ?? 'any') === 'any',
    );
    const any512 = manifest.icons.find(
      (i) => i.sizes === '512x512' && i.type === 'image/png' && (i.purpose ?? 'any') === 'any',
    );
    const maskable512 = manifest.icons.find(
      (i) => i.sizes === '512x512' && i.type === 'image/png' && i.purpose === 'maskable',
    );

    assert.ok(any192, `${manifestPath} requires 192x192 PNG any icon`);
    assert.ok(any512, `${manifestPath} requires 512x512 PNG any icon`);
    assert.ok(maskable512, `${manifestPath} requires separate 512x512 PNG maskable icon`);

    for (const icon of manifest.icons) {
      const diskPath = path.join(ROOT, 'public', icon.src.replace(/^\/+/, ''));
      assert.ok(fs.existsSync(diskPath), `Icon missing on disk: ${icon.src}`);
    }
  }

  assert.ok(
    fs.existsSync(path.join(ROOT, 'public/icons/apple-touch-icon.png')),
    'apple-touch-icon.png must exist for iPhone Home Screen',
  );
});

test('index.html and admin.html have accessible mobile viewports, iOS tags, and manifests', () => {
  const checks = [
    { file: 'index.html', manifestHref: '/manifest.webmanifest' },
    { file: 'admin.html', manifestHref: '/admin-manifest.webmanifest' },
  ];

  for (const { file, manifestHref } of checks) {
    const html = readText(file);
    assert.match(html, /viewport-fit=cover/, `${file} must support notch/Dynamic Island safe area`);
    assert.match(html, /interactive-widget=resizes-content/, `${file} must handle virtual keyboards cleanly`);
    assert.doesNotMatch(html, /maximum-scale=1/, `${file} must not block pinch-zoom accessibility`);
    assert.match(html, /apple-mobile-web-app-capable/, `${file} must support iPhone standalone mode`);
    assert.match(html, /apple-mobile-web-app-status-bar-style/, `${file} must configure iOS status bar`);
    assert.match(html, /apple-touch-icon/, `${file} must include apple-touch-icon PNG`);
    assert.match(html, /format-detection/, `${file} must disable accidental iOS auto-linking`);
    assert.ok(html.includes(manifestHref), `${file} must link ${manifestHref}`);
  }
});

test('Global CSS & Admin CSS protect Android and iPhone viewports, safe areas, and input zoom', () => {
  const indexCss = readText('src/index.css');
  assert.match(indexCss, /100dvh/);
  assert.match(indexCss, /--app-height/);
  assert.match(indexCss, /--keyboard-height/);
  assert.match(indexCss, /#admin-root/);
  assert.match(indexCss, /-webkit-tap-highlight-color:\s*transparent/);
  assert.match(indexCss, /overscroll-behavior-y:\s*none/);
  assert.match(indexCss, /env\(safe-area-inset-top\)/);
  assert.match(indexCss, /env\(safe-area-inset-bottom\)/);
  assert.match(indexCss, /env\(safe-area-inset-left\)/);
  assert.match(indexCss, /font-size:\s*max\(16px,\s*1rem\)/);

  const adminCss = readText('src/components/admin-v2/adminV2.css');
  assert.match(adminCss, /100dvh/);
  assert.match(adminCss, /env\(safe-area-inset-bottom\)/);
  assert.match(adminCss, /env\(safe-area-inset-top\)/);
});

test('Service Worker supports both manifests, subpath scope, offline fallback, and Web Push', () => {
  const sw = readText('public/sw.js');
  assert.match(sw, /self\.registration\.scope/);
  assert.match(sw, /manifest\.webmanifest/);
  assert.match(sw, /admin-manifest\.webmanifest/);
  assert.match(sw, /addEventListener\('push'/);
  assert.match(sw, /addEventListener\('notificationclick'/);
  assert.match(sw, /Đang ngoại tuyến/);
});

test('Platform detection accurately identifies iPhone, iPadOS, Android, and In-App WebViews', () => {
  withMockNavigator(
    {
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
    },
    () => {
      assert.equal(isIosDevice(), true);
      assert.equal(isAndroidDevice(), false);
      assert.equal(isInAppBrowser(), false);
      assert.equal(getMobilePlatform(), 'ios');
    },
  );

  withMockNavigator(
    {
      userAgent:
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
      platform: 'MacIntel',
      maxTouchPoints: 5,
    },
    () => {
      assert.equal(isIosDevice(), true);
      assert.equal(getMobilePlatform(), 'ios');
    },
  );

  withMockNavigator(
    {
      userAgent:
        'Mozilla/5.0 (Linux; Android 15; Pixel 9 Pro) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
    },
    () => {
      assert.equal(isIosDevice(), false);
      assert.equal(isAndroidDevice(), true);
      assert.equal(isInAppBrowser(), false);
      assert.equal(getMobilePlatform(), 'android');
    },
  );

  withMockNavigator(
    {
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Zalo/24.09.01',
    },
    () => {
      assert.equal(isIosDevice(), true);
      assert.equal(isInAppBrowser(), true);
    },
  );

  withMockNavigator(
    {
      userAgent:
        'Mozilla/5.0 (Linux; Android 14; SM-S928B Build/UP1A; wv) AppleWebKit/537.36 [FBAN/EMA;FBAV/440.0.0.0]',
    },
    () => {
      assert.equal(isAndroidDevice(), true);
      assert.equal(isInAppBrowser(), true);
    },
  );
});

test('Both Member App and Standalone Admin Portal mount mobile viewport hooks and install UI', () => {
  const memberApp = readText('src/App.jsx');
  assert.match(memberApp, /useMobileViewport/);
  assert.match(memberApp, /PwaInstallPushBar/);

  const standaloneAdmin = readText('src/pages/StandaloneAdminApp.tsx');
  assert.match(standaloneAdmin, /useMobileViewport/);
  assert.match(standaloneAdmin, /initPwaInstallCapture/);
  assert.match(standaloneAdmin, /registerAppServiceWorker/);

  const adminPortal = readText('src/components/admin-v2/AdminPortalV2.tsx');
  assert.match(adminPortal, /AdminPwaInstallButton/);

  const adminSettings = readText('src/components/admin-v2/SettingsView.tsx');
  assert.match(adminSettings, /AdminPwaInstallButton/);
});
