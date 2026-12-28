/**
 * Expo config plugin: a silent Android share target.
 *
 * expo-share-intent opens the main app when you share — by design. We instead
 * want "share -> saved -> stay in the sender app", with as little running as
 * possible. The Kotlin for it is in ./share-target and copied in at prebuild:
 *
 *   ReceiverActivity  the invisible entry in the share sheet. Writes the share
 *                     to files/linkvault/inbox/, one file each, and finishes.
 *   ShareJobs         uploads it as an Android job, so it goes out at once or as
 *                     soon as there is a connection, with the app closed. Needs
 *                     APP_SECRET in the environment at prebuild (a CI secret);
 *                     without it, shares wait until the app opens.
 *   ShareProcess      both of the above run in a small process of their own that
 *                     never loads React Native and ends itself seconds later.
 *   AwayWatch         closes the app itself once it has been out of sight for a
 *                     few minutes.
 *
 * The JS side (src/lib/inbox.ts) takes over whatever is still in the inbox when
 * the app opens; the server recognizes a share that arrives both ways.
 */
const {
  AndroidConfig,
  withAndroidManifest,
  withDangerousMod,
  withMainApplication,
} = require("expo/config-plugins");
const fs = require("fs");
const path = require("path");

const SOURCES = path.join(__dirname, "share-target");
const PROCESS = ":share";

/** A Kotlin string literal. */
const literal = (text) => JSON.stringify(text).replace(/\$/g, "\\$");

/** The Kotlin files with this app's name, package, server and secret filled in. */
function kotlinSources({ pkg, appName, apiUrl, appSecret }) {
  return fs
    .readdirSync(SOURCES)
    .filter((name) => name.endsWith(".kt"))
    .map((name) => ({
      name,
      text: fs
        .readFileSync(path.join(SOURCES, name), "utf8")
        .replaceAll("__PACKAGE__", () => pkg)
        .replaceAll("__APP_NAME__", () => literal(appName))
        .replaceAll("__API_URL__", () => literal(apiUrl))
        .replaceAll("__APP_SECRET__", () => literal(appSecret)),
    }));
}

/** Keeps React Native out of the share process, and starts AwayWatch in the app's. */
function editMainApplication(source) {
  if (source.includes("ShareProcess.isCurrent()")) return source;
  const edited = source.replace(
    /(override fun onCreate\(\) \{\s*?\n(\s*)super\.onCreate\(\)[^\n]*\n)/,
    (all, start, indent) =>
      `${start}${indent}if (ShareProcess.isCurrent()) return\n${indent}AwayWatch.start(this)\n`
  );
  if (edited === source) {
    throw new Error("with-android-share-target: MainApplication.onCreate() looks different now");
  }
  return edited;
}

function editManifest(manifest, pkg, appName) {
  const application = manifest.manifest.application?.[0];
  if (!application) throw new Error("with-android-share-target: no <application> in manifest");

  /** Add a component, in place of one of the same name. */
  const put = (kind, component) => {
    const others = (application[kind] ?? []).filter(
      (c) => c?.$?.["android:name"] !== component.$["android:name"]
    );
    application[kind] = [...others, component];
  };
  put("activity", {
    $: {
      "android:name": `${pkg}.ReceiverActivity`,
      "android:label": appName,
      "android:exported": "true",
      "android:process": PROCESS,
      "android:theme": "@android:style/Theme.NoDisplay",
      "android:noHistory": "true",
      "android:excludeFromRecents": "true",
      "android:taskAffinity": "",
    },
    "intent-filter": [
      {
        action: [{ $: { "android:name": "android.intent.action.SEND" } }],
        category: [{ $: { "android:name": "android.intent.category.DEFAULT" } }],
        data: [{ $: { "android:mimeType": "text/*" } }],
      },
    ],
  });
  put("service", {
    $: {
      "android:name": `${pkg}.ShareJobs`,
      "android:exported": "false",
      "android:permission": "android.permission.BIND_JOB_SERVICE",
      "android:process": PROCESS,
    },
  });
  return manifest;
}

function withShareTarget(config) {
  // jobs that wait for a connection need to be told about it
  config = AndroidConfig.Permissions.withPermissions(config, [
    "android.permission.ACCESS_NETWORK_STATE",
  ]);

  config = withDangerousMod(config, [
    "android",
    (cfg) => {
      const pkg = cfg.android?.package;
      if (!pkg) throw new Error("with-android-share-target: android.package is not set");
      // trim: GitHub secrets often carry a trailing newline
      const appSecret = String(process.env.APP_SECRET ?? "").trim();
      if (!appSecret) {
        console.log(
          "with-android-share-target: no APP_SECRET env at prebuild — shares upload when the app opens"
        );
      }
      const dir = path.join(
        cfg.modRequest.projectRoot,
        ...["android", "app", "src", "main", "java"],
        ...pkg.split(".")
      );
      fs.mkdirSync(dir, { recursive: true });
      const apiUrl = String(cfg.extra?.api?.baseUrl ?? "").replace(/\/+$/, "");
      for (const { name, text } of kotlinSources({ pkg, appName: cfg.name, apiUrl, appSecret })) {
        fs.writeFileSync(path.join(dir, name), text);
      }
      return cfg;
    },
  ]);

  config = withMainApplication(config, (cfg) => {
    cfg.modResults.contents = editMainApplication(cfg.modResults.contents);
    return cfg;
  });

  return withAndroidManifest(config, (cfg) => {
    cfg.modResults = editManifest(cfg.modResults, cfg.android.package, cfg.name);
    return cfg;
  });
}

module.exports = withShareTarget;
