import zh from "../locale/zh.json" with { type: "json" };
import en from "../locale/en.json" with { type: "json" };

export function messages(locale) {
  return /^en(?:[-_]|$)/i.test(locale) ? en.ui : zh.ui;
}
export function formatMessage(template, values) {
  return template.replace(/\{(\w+)\}/g, (_, key) => String(values[key]));
}

// Stable compatibility identifiers: keep existing custom return keys and
// local preferences when upgrading from dsh-magic-shortcuts to dsh-shortcutter.
export const RETURN_ID = "magic-shortcuts.navigate";
export const COPY_URL_ID = "shortcutter.copyUrl";
export const STORAGE_KEY = "dsh.magic-shortcuts.v1";
export const COMMANDS = [
  { id: "sidebar", key: "s", group: "areas" },
  { id: "conversation", key: "c", group: "areas" },
  { id: "right", key: "r", group: "areas" },
  { id: "files", key: "e", group: "areas" },
  { id: "browser", key: "b", group: "areas" },
  { id: "terminal", key: "t", group: "areas" },
  { id: "enter", key: "i", group: "actions" },
  { id: "searchSessions", key: "f", group: "actions" },
  { id: "newSession", key: "n c", group: "actions" },
  { id: "newBrowser", key: "n b", group: "actions" },
  { id: "newTerminal", key: "n t", group: "actions" },
  { id: "closeTab", key: "w", group: "actions" },
  { id: "fullscreen", key: "R", group: "actions" },
  { id: "previous", key: "g b", group: "go" },
  { id: "nextTab", key: "Tab", group: "go" },
  { id: "previousTab", key: "Shift+Tab", group: "go" },
  { id: "plugins", key: "g e", group: "go" },
  { id: "schedules", key: "g a", group: "go" },
  { id: "settings", key: "g s", group: "go" }
];
export function defaultConfig() {
  return { version: 6, autoNavigate: true, bindings: Object.fromEntries(COMMANDS.map(c => [c.id, c.key])) };
}
const FULLWIDTH_KEYS = { "？": "?", "【": "[", "】": "]", "「": "[", "」": "]" };
export function normalizeSequence(value) {
  return String(value).replace(/[？【】「」]/g, ch => FULLWIDTH_KEYS[ch])
    .replace(/⇧\s*tab|shift\s*\+\s*tab/gi, "Shift+Tab")
    .trim().split(/\s+/).map(k => {
      const lower = k.toLowerCase();
      return lower === "space" ? "Space" : lower === "tab" ? "Tab" : lower === "shift+tab" ? "Shift+Tab" : k;
    }).join(" ");
}
export function validateConfig(value, copy = zh.ui) {
  if (!value || ![1, 2, 3, 4, 5, 6].includes(value.version) || typeof value.autoNavigate !== "boolean" || !value.bindings || typeof value.bindings !== "object" || Array.isArray(value.bindings)) return { error: copy.invalidConfig };
  if (value.version === 1) return migrateLegacyConfig(value, copy);
  const config = defaultConfig(), used = new Map(), notes = [], missing = [];
  config.autoNavigate = value.autoNavigate;
  const reserved = value.version < 5 ? ["g", "?"] : ["g", "n", "?"];
  const supported = value.version === 2 ? /^(?:[a-zA-Z0-9]|g [a-zA-Z0-9?])$/
    : value.version < 5 ? /^(?:[a-zA-Z0-9\[\]]|g [a-zA-Z0-9?\[\]])$/
    : /^(?:[a-zA-Z0-9\[\]]|Tab|Shift\+Tab|(?:g|n) (?:[a-zA-Z0-9?\[\]]|Tab|Shift\+Tab))$/;
  for (const command of COMMANDS) {
    const binding = value.bindings[command.id];
    const canBackfill = binding === undefined && ((value.version === 2 && command.id === "closeTab")
      || (value.version < 4 && ["plugins", "schedules"].includes(command.id))
      || (value.version < 6 && command.id === "searchSessions"));
    if (canBackfill) { missing.push(command); continue; }
    if (typeof binding !== "string") return { error: formatMessage(copy.missingBinding, { label: copy.commands[command.id] }) };
    const key = normalizeSequence(binding);
    if (reserved.includes(key)) return { error: copy.reserved };
    if (key && !supported.test(key)) return { error: formatMessage(copy.invalidBinding, { label: copy.commands[command.id] }) };
    if (key && used.has(key)) return { error: formatMessage(copy.duplicateBinding, { key, other: used.get(key), label: copy.commands[command.id] }) };
    if (key) used.set(key, copy.commands[command.id]);
    config.bindings[command.id] = key;
  }
  const moveDefault = (id, from, to) => {
    const label = copy.commands[id];
    if (config.bindings[id] !== from) return;
    used.delete(from);
    if (used.has(to)) {
      config.bindings[id] = "";
      notes.push(formatMessage(copy.keyTaken, { key: to, label }));
    } else {
      config.bindings[id] = to;
      used.set(to, label);
    }
  };
  // Only old defaults move. A v5 user can still deliberately assign [ / ] / B / T / g p,
  // and custom bindings or explicit unbinding always survive an upgrade.
  if (value.version === 2) {
    moveDefault("nextTab", "g t", "]");
    moveDefault("previousTab", "g T", "[");
  }
  if (value.version < 4) {
    moveDefault("previous", "g a", "g b");
  }
  if (value.version < 5) {
    for (const c of COMMANDS) {
      if (c.id !== "newSession" && config.bindings[c.id] === "n") {
        used.delete("n");
        config.bindings[c.id] = "";
        notes.push(formatMessage(copy.newPrefix, { label: copy.commands[c.id] }));
      }
    }
    moveDefault("newSession", "n", "n c");
    moveDefault("newBrowser", "B", "n b");
    moveDefault("newTerminal", "T", "n t");
    moveDefault("nextTab", "]", "Tab");
    moveDefault("previousTab", "[", "Shift+Tab");
    moveDefault("plugins", "g p", "g e");
  }
  for (const command of missing) {
    if (used.has(command.key)) {
      config.bindings[command.id] = "";
      notes.push(formatMessage(copy.keyTaken, { key: command.key, label: copy.commands[command.id] }));
    } else {
      config.bindings[command.id] = command.key;
      used.set(command.key, copy.commands[command.id]);
    }
  }
  return { config, ...(notes.length ? { notice: notes.join(" ") } : {}) };
}
function migrateLegacyConfig(value, copy) {
  const legacy = COMMANDS.filter(c => !["newBrowser", "newTerminal", "closeTab", "plugins", "schedules", "searchSessions"].includes(c.id)).concat([
    { id: "autoNav" }, { id: "help" }
  ]);
  const bindings = {}, used = new Set(), notes = [];
  // Validate the old schema before migrating. Never replace corrupt preferences
  // with defaults, or write storage merely because the plugin has been loaded.
  for (const command of legacy) {
    let key = value.bindings[command.id];
    if (command.id === "newSession" && key === undefined) {
      key = Object.values(value.bindings).some(k => typeof k === "string" && normalizeSequence(k) === "n") ? "" : "n";
    } else if (command.id === "previous" && value.bindings.previous === "g b") {
      // Keep explicit v1 custom g b intact; untouched v1 default was g a.
      key = "g b";
    }
    if (typeof key !== "string") return { error: formatMessage(copy.missingBinding, { label: copy.commands[command.id] }) };
    key = normalizeSequence(key);
    if (key && (!/^(?:[a-zA-Z0-9]|(?:g|Space) [a-zA-Z0-9?])$/.test(key) || ["g", "?"].includes(key))) return { error: formatMessage(copy.legacyInvalid, { label: copy.commands[command.id] }) };
    if (key && used.has(key)) return { error: formatMessage(copy.legacyDuplicate, { key }) };
    if (key) used.add(key);
    if (["autoNav", "help"].includes(command.id)) continue;
    bindings[command.id] = key.startsWith("Space ") ? "" : key;
    if (key.startsWith("Space ") && !(command.id === "settings" && key === "Space s")) notes.push(formatMessage(copy.legacySpace, { label: copy.commands[command.id] }));
  }
  // Existing custom keys win over newly introduced defaults, including g s.
  const addDefault = (id, key) => {
    const occupied = Object.values(bindings).includes(key);
    bindings[id] = occupied ? "" : key;
    if (occupied) notes.push(formatMessage(copy.keyTaken, { key, label: copy.commands[id] }));
  };
  if (normalizeSequence(value.bindings.settings) === "Space s") addDefault("settings", "g s");
  addDefault("newBrowser", "B"); addDefault("newTerminal", "T"); addDefault("closeTab", "w");
  const result = validateConfig({ version: 2, autoNavigate: value.autoNavigate, bindings }, copy);
  return result.error ? result : { ...result, notice: [...notes, result.notice].filter(Boolean).join(" ") };
}
export function readConfig(raw, copy = zh.ui) {
  if (raw === null) return { config: defaultConfig() };
  try { return validateConfig(JSON.parse(raw), copy); }
  catch { return { error: copy.invalidData }; }
}
export function tokenFromGesture(g) {
  if (g.code === "Escape") return "Escape";
  if (g.code === "Space") return "Space";
  if (g.code === "Tab") return g.shift ? "Shift+Tab" : "Tab";
  if (g.code === "Slash" && g.shift) return "?";
  if (g.code === "BracketLeft" && !g.shift) return "[";
  if (g.code === "BracketRight" && !g.shift) return "]";
  if (/^Key[A-Z]$/.test(g.code)) return g.shift ? g.code.slice(3) : g.code.slice(3).toLowerCase();
  if (/^Digit[0-9]$/.test(g.code) && !g.shift) return g.code.slice(5);
  return "";
}
export function resolveSequence(bindings, prefix, key) {
  if (key === "Escape") return { consume: true, prefix: "", dismiss: !prefix };
  if (!key) return { consume: false, prefix };
  if (prefix) {
    const command = COMMANDS.find(c => bindings[c.id] === `${prefix} ${key}`)?.id;
    if (!command && prefix === "g" && /^[1-9]$/.test(key)) return { consume: true, prefix: "", tabIndex: Number(key) - 1 };
    return { consume: true, prefix: "", command };
  }
  if (key === "g" || key === "n") return { consume: true, prefix: key };
  if (key === "?") return { consume: true, prefix: "", toggleHints: true };
  const command = COMMANDS.find(c => bindings[c.id] === key)?.id;
  return { consume: !!command, prefix: "", command };
}
export function cycleIndex(length, currentIndex, direction) {
  if (!length) return -1;
  return (Math.max(0, currentIndex) + direction + length) % length;
}
export function normalizeHttpUrl(value) {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (!trimmed) return "";
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.href : "";
  } catch {
    return "";
  }
}
export function isAbsoluteFilePath(value) {
  return typeof value === "string" && /^(?:\/|[A-Za-z]:[\\/]|\\\\)/u.test(value);
}
export function resolveEntryPath(rawPath, rootPath = "") {
  if (typeof rawPath !== "string" || !rawPath) return "";
  if (isAbsoluteFilePath(rawPath)) return rawPath;
  if (!isAbsoluteFilePath(rootPath)) return "";
  const separator = rootPath.includes("\\") && !rootPath.includes("/") ? "\\" : "/";
  const base = rootPath.replace(/[/\\]+$/, "");
  const relative = rawPath.replace(/^[/\\]+/, "");
  return relative ? `${base}${separator}${relative}` : base;
}
export function formatCopiedUrlToast(url, copy = zh.ui) {
  try {
    const host = new URL(url).host;
    return host ? formatMessage(copy.copiedHost, { host }) : copy.copiedUrl;
  } catch {
    return copy.copiedUrl;
  }
}
