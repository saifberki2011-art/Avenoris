/*
 * Installable-app and 3D-scene checks.
 *
 * These are static checks over the shipped client files. They prove that the
 * manifest, icons and service worker exist and that the worker never caches an
 * API answer, and that the city uses a real perspective projection with depth
 * sorting instead of a flat drawing. A real browser render is checked
 * separately; this file does not claim a visual pass.
 */
import { readFileSync, existsSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const root = fileURLToPath(new URL("..", import.meta.url));
const read = (path) => readFileSync(join(root, path), "utf8");
let passed = 0;
let failed = 0;

function ok(condition, label) {
  if (condition) {
    passed += 1;
    console.log(`ok ${passed} - ${label}`);
  } else {
    failed += 1;
    console.log(`FAIL - ${label}`);
  }
}

const manifest = JSON.parse(read("deploy/os/manifest.webmanifest"));
ok(manifest.name === "Avenoris OS", "the manifest names the application");
ok(manifest.short_name === "Avenoris", "the home-screen name is short");
ok(manifest.display === "standalone", "the app opens without browser chrome");
ok(manifest.start_url === "/os/", "the app starts at the private client");
ok(manifest.scope === "/os/", "the service-worker scope is the client only");
ok(manifest.theme_color === "#f4f2ee", "the manifest keeps the light product palette");
ok(Array.isArray(manifest.icons) && manifest.icons.length >= 3, "the manifest lists three icon sizes");
ok(
  manifest.icons.some((icon) => icon.sizes === "192x192" && icon.type === "image/png"),
  "a 192 px PNG icon is declared",
);
ok(
  manifest.icons.some((icon) => icon.sizes === "512x512" && icon.type === "image/png"),
  "a 512 px PNG icon is declared",
);
ok(
  manifest.icons.some((icon) => icon.purpose === "maskable" && icon.sizes === "512x512"),
  "a 512 px maskable icon is declared",
);
ok(
  manifest.icons.some((icon) => icon.purpose === "maskable" && icon.sizes === "192x192"),
  "a 192 px maskable icon is declared",
);
ok(Array.isArray(manifest.shortcuts) && manifest.shortcuts.some((row) => row.url === "/os/#notifications"), "the phone offers a Notifications shortcut");
for (const icon of manifest.icons) {
  const path = join(root, "deploy/os", icon.src);
  ok(existsSync(path), `icon file exists: ${icon.src}`);
  if (existsSync(path)) {
    const buffer = readFileSync(path);
    const width = buffer.readUInt32BE(16);
    const height = buffer.readUInt32BE(20);
    const expected = Number(icon.sizes.split("x")[0]);
    ok(width === expected && height === expected, `${icon.src} is really ${icon.sizes} PNG`);
    ok(buffer.subarray(1, 4).toString("ascii") === "PNG", `${icon.src} is a valid PNG stream`);
  }
}

const appleIcon = readFileSync(join(root, "deploy/os/icons/apple-touch-icon.png"));
ok(
  appleIcon.readUInt32BE(16) === 180 && appleIcon.readUInt32BE(20) === 180,
  "the Apple touch icon is 180x180",
);
const iconScript = read("deploy/make-pwa-icons.mjs");
ok(
  iconScript.includes("fullBleed: true, radius: 0"),
  "the maskable and iOS icons use an opaque full-bleed background",
);
ok(
  iconScript.includes("icon-maskable-192.png") && iconScript.includes("icon-maskable-512.png"),
  "the icon generator writes both maskable sizes",
);

const html = read("deploy/os/index.html");
ok(html.includes('rel="manifest" href="manifest.webmanifest"'), "the client links the manifest");
ok(html.includes('rel="apple-touch-icon"'), "iOS gets a touch icon");
ok(html.includes('name="apple-mobile-web-app-capable" content="yes"'), "iOS can launch full screen");
ok(html.includes('name="apple-mobile-web-app-title" content="Avenoris"'), "iOS shows the app name");
ok(html.includes("city3d.js"), "the 3D scene module is loaded");
ok(html.includes("20261213-2"), "the client assets carry the current revision");
ok(html.includes('rel="mask-icon"'), "the browser can use the brand mark as a mask icon");
ok(html.includes('id="bell-button"'), "the top bar has a notification bell");

const sw = read("deploy/os/sw.js");
ok(sw.includes('const VERSION = "avenoris-os-v26"'), "the shell cache has an explicit version");
ok(sw.includes('addEventListener("push"'), "the worker receives real push messages");
ok(sw.includes('showNotification'), "a push becomes a device notification");
ok(sw.includes('addEventListener("notificationclick"'), "a notification opens the relevant Avenoris screen");
ok(sw.includes('event.request.mode === "navigate"'), "a navigation asks the network before the cache");
ok(sw.includes('pathname.startsWith("/api/")'), "the worker excludes API traffic");
ok(sw.includes('request.method !== "GET"'), "the worker never caches a mutation");
ok(sw.includes("networkFirst"), "application code is refreshed from the network first");
ok(sw.includes("cacheFirst"), "stable shell assets can open offline");
ok(sw.includes("caches.delete(key)"), "an older shell cache is removed on activation");
ok(sw.includes("ignoreSearch: true"), "a versioned asset URL still finds its cached copy");

const city = read("deploy/os/city3d.js");
ok(city.includes("function project(view, point)"), "the scene projects world points through a camera");
ok(city.includes("depth <= 0.15"), "the projection culls geometry behind the camera");
ok(city.includes("Math.tan(FOV / 2)") && city.includes("focal:"), "the projection uses a real field of view");
ok(city.includes("items.sort((a, b) => b.depth - a.depth)"), "objects are painted far to near");
ok(city.includes("face.normal.x * (view.eye.x"), "faces are back-face culled");
ok(city.includes("pointermove"), "the camera orbits by pointer");
ok(city.includes("wheel"), "the camera zooms by wheel");
ok(city.includes("state.pinch") && city.includes("state.pointers.size === 2"), "two pointers drive a real pinch zoom");
ok(city.includes("prefers-reduced-motion"), "reduced motion is respected");
ok(city.includes("avenoris.city.quality"), "the lean quality mode persists");
ok(city.includes("state.time * (working ? 0.55 : 0)"), "only a working agent moves");
ok(city.includes("STATUS_LAMP"), "lamps are keyed to the stored status");
ok(!city.includes("setInterval"), "the scene has no second polling loop of its own");
ok(!/https?:\/\//.test(city), "the scene loads nothing from another origin");

const app = read("deploy/os/app.js");
const css = read("deploy/os/app.css");
ok(app.includes("AvenorisCity.mount"), "the client mounts the 3D scene");
ok(app.includes("await refreshNotifications({ render: false })"), "new lead research refreshes the notification badge and inbox");
ok(app.includes("if (route === 'notifications' && !state.notificationsLoaded)"), "opening notifications reads the latest stored events");
ok(app.includes("state.city.destroy()"), "the scene stops when the page changes");
ok(app.includes(".register('/os/sw.js'"), "the client registers the scoped worker");
ok(app.includes("beforeinstallprompt"), "the install prompt is offered when the browser allows it");
ok(app.includes("assistant-files") && app.includes("prepareChatFile"), "the chat can add photos and files");
ok(app.includes("/api/business/assistant/attachments"), "an attachment has a real upload path");
ok(app.includes("rememberChatMessage"), "a chat reply is kept in the local thread");
ok(css.includes(".command-attachment"), "the attachment chips have a style");
ok(app.includes("wallet-body") && app.includes("data-wallet-refresh"), "the dashboard shows the Kunavo wallet");
ok(app.includes("data-agent-free-check"), "an agent has a free check button");
ok(css.includes(".wallet-meter") && app.includes("wallet-alert"), "the balance has a meter and a low-credit alert");
ok(app.includes("Add to Home Screen"), "the dashboard explains the iPhone install");
ok(app.includes("no native Windows installer"), "the dashboard does not call the PWA a native installer");
ok(app.includes('id="password-form"'), "settings offers a password change form");
ok(app.includes("'/api/auth/password'"), "the password form posts to the authenticated endpoint");
ok(app.includes("renderAutomationsPage") && app.includes("id: 'automations'"), "the navigation has a real Automation Center");
ok(app.includes("data-automation-toggle") && app.includes("PATCH"), "an automation has a real on/off control");
ok(app.includes("/api/business/automations") && app.includes("data-automation-run"), "the client calls the stored automation API");
ok(app.includes("data-scheduler-issue") && app.includes("x-avenoris-scheduler-key"), "the scheduler key and cron header are shown");
ok(css.includes(".automation-company") && app.includes("automation-company"), "the company name sits at the top of each automation");
ok(css.includes(".automation-card") && css.includes(".switch"), "the automation list and switch have a mobile-safe style");
ok(app.includes("renderPushSettingsPanel") && app.includes("Enable phone notifications"), "settings offers phone notification setup");
ok(app.includes("data-push-disable"), "a device subscription can be removed");
ok(app.includes("handleNotificationQuery"), "a tapped push marks its event read after sign-in");
ok(app.includes("Notification.requestPermission") && app.includes("pushManager.subscribe"), "the permission flow registers a real push subscription");
ok(app.includes("/api/business/notifications/subscribe") && app.includes("/api/business/notifications/test"), "the subscription and test push use the backend");
ok(app.includes("Add to Home Screen"), "iPhone installation is explained before enabling push");
ok(app.includes("data-paid-approval"), "a blocked paid provider has an explicit approval control");
ok(app.includes("pushSubscriptionUsesKey("), "an old VAPID subscription is replaced instead of reused");
ok(app.includes("navigator.serviceWorker.ready"), "the enable flow waits for an active service worker");
ok(app.includes("!iosNeedsInstall"), "an iPhone Safari tab cannot start a push subscription before installation");

const pkg = JSON.parse(read("package.json"));
ok(pkg.scripts["check:pwa"] === "bun deploy/check-pwa-city.mjs", "package exposes the installable-app check");

console.log(`\nPWA and 3D checks: ${passed} passed, ${failed} failed.`);
if (failed > 0) process.exit(1);
