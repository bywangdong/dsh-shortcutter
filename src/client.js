window.__ModuleLoader__.load({
  id: "dsh-shortcutter",
  factory(require) {
    const React = require("react");
    const { createPortal } = require("react-dom");
    const { closeTopModal } = require("@deepseek-ai/dsh-client-ui-primitives");
    const h = React.createElement;
    /* BUILD_CORE */
    /* BUILD_NAVIGATION */
    /* BUILD_TOOLS */
    /* BUILD_TOOL_NAVIGATION */
    /* BUILD_SESSION_SEARCH */
    /* BUILD_CSS */
    const inject = ["slots", "shortcuts", "layout", "sidebarRight", "resources", "conversation", "sessions", "workspaces", "uiWorkspace", "webTerminals"];
    // which-key timing. Passive entry (mouse, blur, window focus, handoffs) is
    // silent; only an explicit keyboard return that is followed by a pause
    // previews the keys. A quick follow-up key cancels the preview entirely.
    const HINT_DELAY_MS = 450;
    const HINT_VISIBLE_MS = 2000;
    const HINT_RESUME_MS = 800;
    const PREFIX_TIMEOUT_MS = 4000;
    const NOTICE_MS = 4200;
    const TOAST_MS = 1600;
    const TOAST_EXIT_MS = 200;
    const DEFAULT_RETURN_BINDING = { code: "Escape", modifiers: ["alt"] };
    const DEFAULT_COPY_URL_BINDING = { code: "KeyC", modifiers: ["primary", "shift"] };
    const RETURN_PRESETS = [
      { key: "default", reset: true, binding: DEFAULT_RETURN_BINDING },
      { key: "control", reset: false, binding: { code: "Escape", modifiers: ["control"] } }
    ];
    const normalizeModifier = modifier => modifier === "primary" ? "meta" : modifier;
    const sameBinding = (a, b) => !!a && !!b && a.code === b.code && a.secondCode === b.secondCode
      && (a.modifiers?.length || 0) === (b.modifiers?.length || 0)
      && (a.modifiers || []).map(normalizeModifier).every(m => (b.modifiers || []).map(normalizeModifier).includes(m));

    function apply(ctx) {
      const locale = ctx.get?.("locale") ?? ctx.locale;
      const currentCopy = () => messages(locale?.getSnapshot?.()?.active || document.documentElement.lang);
      let copy = currentCopy();
      let anchor, scopeAnchor, root, layer, alive = true, runtimeActive = false, revision = 0, serial = 0, pending, pendingTimer;
      let navigationObserver, navigationScope = null, manualNavigation = false, handledEscape = false, altGraph = false;
      let navigating = false, hints = false, prefix = "", area = "conversation", target;
      let entryHint = false, hintDelayTimer, hintTimer, hintDeadline = 0, hintRemaining = 0, hoverPoint;
      let prefixShown = false, prefixToken = 0, prefixShowTimer, prefixExpireTimer;
      let firstNavigation = true, seenSession = false, inputReset = 0, resetTimer, submitTimer;
      let notice = "", noticeCompact = false, noticeTone = "", noticeSeq = 0, noticeLeaving = false, noticeTimer, noticeExitTimer, returnElement;
      let searchRequest, searchDialog, sessionStatus, sessionHistory = [];
      let raw = null, storageError = "", config = defaultConfig(), stopRecording = () => {};
      let splitsActive = false, stopRuntimeEffects = null;
      const listeners = new Set();
      const toolHistory = createToolTabHistory();
      try {
        raw = localStorage.getItem(STORAGE_KEY);
        const loaded = readConfig(raw, copy);
        if (loaded.config) { config = loaded.config; storageError = loaded.notice || ""; }
        else storageError = loaded.error;
      } catch { storageError = copy.readFailed; }
      let published;
      const publish = (force = false) => {
        if (!alive) return;
        const active = ctx.sidebarRight.active();
        // Targets are fresh host objects: compare their occurrence and navigation
        // identity, not the wrapper. A pending view commit can explicitly wake us.
        const next = [splitsActive, navigating, hints, entryHint, prefix, prefixShown, area, activePanel(), navigationScope, pending, notice, noticeCompact, noticeTone, noticeSeq, noticeLeaving,
          config, raw, storageError, searchRequest, mounted(), active?.id, active?.kind, active?.contentId,
          ctx.sidebarRight.isExpanded(), target?.sessionId, target?.paneId, target?.host,
          target?.tabId, target?.occurrence, target?.navigationRevision];
        if (!force && published && next.every((value, index) => value === published[index])) return;
        published = next;
        revision++; for (const fn of listeners) fn();
      };
      const subscribe = fn => { listeners.add(fn); return () => listeners.delete(fn); };
      // Cancels both a scheduled preview and a visible one.
      const clearHint = () => {
        clearTimeout(hintDelayTimer); clearTimeout(hintTimer);
        hintDelayTimer = hintTimer = hoverPoint = undefined;
        entryHint = false; hintRemaining = 0;
      };
      const runHintTimer = ms => {
        clearTimeout(hintTimer);
        hintDeadline = performance.now() + ms;
        hintTimer = setTimeout(() => { hintTimer = hoverPoint = undefined; entryHint = false; publish(); }, ms);
      };
      const pauseHint = () => {
        if (!entryHint || hintTimer === undefined) return;
        hintRemaining = Math.max(0, hintDeadline - performance.now());
        clearTimeout(hintTimer); hintTimer = undefined;
      };
      const resumeHint = () => {
        if (entryHint && hintTimer === undefined) runHintTimer(Math.max(hintRemaining, HINT_RESUME_MS));
      };
      // Explicit keyboard return only. A visible preview just restarts its
      // reading time; otherwise wait for a pause so quick sequences stay quiet.
      const scheduleHint = () => {
        if (entryHint) { runHintTimer(HINT_VISIBLE_MS); return; }
        clearHint();
        hintDelayTimer = setTimeout(() => {
          hintDelayTimer = undefined;
          if (!alive || !runtimeActive || !navigating || prefix || hints) return;
          entryHint = true; runHintTimer(HINT_VISIBLE_MS); publish();
        }, HINT_DELAY_MS);
      };
      // g waits for its second key. Show its menu only after a pause (or at once
      // when help is already visible), and abandon a forgotten prefix.
      const enterPrefix = (key, immediate) => {
        const token = ++prefixToken;
        prefix = key; prefixShown = immediate;
        clearTimeout(prefixShowTimer); clearTimeout(prefixExpireTimer);
        if (!immediate) prefixShowTimer = setTimeout(() => {
          if (alive && runtimeActive && token === prefixToken && prefix) { prefixShown = true; publish(); }
        }, HINT_DELAY_MS);
        prefixExpireTimer = setTimeout(() => {
          if (alive && runtimeActive && token === prefixToken && prefix) { prefix = ""; prefixShown = false; publish(); }
        }, PREFIX_TIMEOUT_MS);
      };
      const clearPrefixTimers = () => { prefixToken++; clearTimeout(prefixShowTimer); clearTimeout(prefixExpireTimer); };
      const mounted = () => ctx.sidebarRight.mounted.getSnapshot();
      const activePanel = () => ctx.layout.panelInfo?.getSnapshot()?.activePanelId || null;
      const tabs = () => ctx.sidebarRight.openTabs.getSnapshot().filter(t => t.sessionId === mounted());
      const own = element => !!element && (!!root?.contains(element) || !!layer?.contains(element) || !!searchDialog?.contains(element));
      const visible = el => !!el?.isConnected && !!el.getClientRects().length && getComputedStyle(el).visibility !== "hidden";
      const orderedTabs = () => orderToolTabs(tabs(), [...document.querySelectorAll('[role="tab"][data-dockkit-tab]')]
        .filter(el => visible(el) && el.closest("[data-sidebar-right-session]")?.getAttribute("data-sidebar-right-session") === mounted())
        .map(el => el.getAttribute("data-dockkit-tab")));
      const rememberActiveTool = () => {
        if (ctx.sidebarRight.isExpanded()) toolHistory.remember(mounted(), ctx.sidebarRight.active()?.id, tabs());
      };
      const navigationContext = options => readNavigationContext(document, { enabled: config.autoNavigate || manualNavigation, ...options });
      // Read layout geometry only. The indicator belongs to our overlay; no
      // classes, styles, listeners or focus handlers are added to host panels.
      const columns = () => {
        const frame = root?.closest("[data-shell-overlay]")?.parentElement;
        const right = frame?.querySelector(":scope > [data-rightbar-col]");
        const conversation = right?.previousElementSibling;
        const sidebar = conversation?.previousElementSibling;
        return { frame, right, conversation, sidebar };
      };
      const returnRow = () => ctx.shortcuts.catalog.getSnapshot().find(row => row.id === RETURN_ID);
      const copyUrlRow = () => ctx.shortcuts.catalog.getSnapshot().find(row => row.id === COPY_URL_ID);
      const returnUsable = row => !!row?.binding && !row.issue && !row.conflicts?.length;
      const returnLabel = () => { const row = returnRow(); return returnUsable(row) ? row.keys.join(" ") : copy.unbound; };
      const clearNotice = () => {
        clearTimeout(noticeTimer); clearTimeout(noticeExitTimer);
        noticeTimer = noticeExitTimer = undefined;
        notice = ""; noticeCompact = false; noticeTone = ""; noticeLeaving = false;
      };
      const tell = (text, compact = false, tone = "") => {
        clearTimeout(noticeTimer); clearTimeout(noticeExitTimer);
        noticeSeq++;
        notice = text; noticeCompact = compact; noticeTone = tone; noticeLeaving = false;
        publish();
        if (compact) {
          noticeTimer = setTimeout(() => {
            noticeTimer = undefined;
            if (!alive || !runtimeActive || !notice) return;
            noticeLeaving = true; publish();
            noticeExitTimer = setTimeout(() => {
              noticeExitTimer = undefined;
              if (!alive || !runtimeActive) return;
              clearNotice(); publish();
            }, TOAST_EXIT_MS);
          }, TOAST_MS - TOAST_EXIT_MS);
        } else {
          noticeTimer = setTimeout(() => {
            noticeTimer = undefined;
            if (!alive || !runtimeActive) return;
            clearNotice(); publish();
          }, NOTICE_MS);
        }
      };
      const cancelPending = () => {
        clearTimeout(pendingTimer);
        if (!pending) return;
        pending = undefined; publish();
      };
      const rememberArea = element => {
        const focused = ctx.sidebarRight.focusedTarget(element);
        if (focused) {
          toolHistory.remember(focused.sessionId, focused.tabId, tabs());
          target = focused;
          area = tabs().find(t => t.tabId === focused.tabId)?.kind || "right";
        } else if (!own(element) && element instanceof Element) {
          const layout = columns();
          if (layout.sidebar?.contains(element)) { area = "sidebar"; target = undefined; }
          else if (layout.conversation?.contains(element)) { area = "conversation"; target = undefined; }
        }
      };
      const focusScopeAnchor = scope => (scope
        ? (scopeAnchor?.isConnected && scope.contains(scopeAnchor) ? scopeAnchor : scope)
        : anchor);
      const take = (token, infer = false, nativeWebviewTarget = null, hint = false) => {
        if (!alive || !runtimeActive || !anchor || (token !== undefined && pending?.id !== token)) return;
        const context = navigationContext({ nativeWebviewTarget });
        if (["menu", "modal", "inactive", "composition"].includes(context.reason)) { cancelPending(); return; }
        if (infer) rememberArea(document.activeElement);
        if (!own(document.activeElement) && visible(document.activeElement)) returnElement = document.activeElement;
        cancelPending(); prefix = ""; hints = false;
        manualNavigation = true;
        // The native shortcut service has verified the foreground window and
        // embedding owner. Bring keyboard ownership back to the outer document
        // once; focusing the anchor alone can leave input in the native guest.
        if (nativeWebviewTarget && !document.hasFocus()) {
          firstNavigation = false;
          window.focus();
        }
        focusScopeAnchor(context.scope).focus({ preventScroll: true });
        navigationObserver?.refresh();
        if (navigating) firstNavigation = false;
        // Native WebView focus can settle on a later event; the delayed preview
        // checks navigation again and never changes focus itself.
        if (hint) scheduleHint();
        publish();
      };
      const handleEscape = (targetEl, { prevent, stop }) => {
        if (!(targetEl instanceof Element) || targetEl !== document.activeElement) return false;
        if (targetEl.classList?.contains("sc-capture")) return false;
        if (isNavigationContent(targetEl) || targetEl.closest('[data-approval-key], iframe, webview, .xterm, [inert]')) return false;
        const context = navigationObserver?.refresh() || navigationContext();
        if (["menu", "modal", "inactive", "composition"].includes(context.reason)) return false;
        if (!context.scope && [...document.querySelectorAll('[data-session-panel="overlay"]')].some(visible)) return false;
        if (context.scope) {
          if (context.reason === "input") {
            prevent(); stop();
            inputReset++; take(undefined, false, null, true);
            return true;
          }
          if (context.navigating && (prefix || hints || entryHint)) {
            prevent(); stop();
            inputReset++; prefix = ""; hints = false; clearHint(); clearPrefixTimers();
            if (own(targetEl)) focusScopeAnchor(context.scope).focus({ preventScroll: true });
            publish();
            return true;
          }
          return false;
        }
        if (!context.navigating) {
          if (context.reason === "input") {
            prevent();
            inputReset++; take(undefined, true, null, true);
            return true;
          }
          const layout = columns();
          const from = layout.sidebar?.contains(targetEl) ? "sidebar"
            : layout.conversation?.contains(targetEl) ? "conversation"
            : targetEl === document.body && ["sidebar", "conversation"].includes(area) ? area : undefined;
          if (!from) return false;
          prevent();
          inputReset++; area = from; target = undefined; take(undefined, false, null, true);
          return true;
        }
        // In main-shell navigation mode, Escape dismisses prefixes/hints and is
        // always consumed so DSH's conversation double-Escape never aborts a turn.
        prevent();
        inputReset++; clearHint();
        prefix = ""; clearPrefixTimers(); hints = false;
        if (own(targetEl)) anchor?.focus({ preventScroll: true });
        publish();
        return true;
      };
      const requestNavigation = (toolTarget, force = false, extra = {}) => {
        cancelPending();
        if (!runtimeActive || (!toolTarget && !config.autoNavigate && !force) || !document.hasFocus()) return;
        pending = { id: ++serial, session: mounted(), toolTarget, origin: document.activeElement, ...extra };
        // A timeout only abandons the request. It never takes focus or retries.
        pendingTimer = setTimeout(() => {
          if (alive && runtimeActive && pending) { cancelPending(); tell(copy.stillLoading); }
        }, 5000);
        publish();
      };
      const requestInput = (enter, toolTarget, extra = {}) => {
        cancelPending();
        if (!runtimeActive || !document.hasFocus()) return;
        const id = ++serial;
        pending = { id, session: mounted(), toolTarget, enter, origin: document.activeElement, ...extra };
        pendingTimer = setTimeout(() => {
          if (alive && runtimeActive && pending?.id === id) { cancelPending(); tell(copy.inputLoading); }
        }, 5000);
        publish();
      };
      const inPaneTarget = (captured, el) => {
        if (!captured?.tabId || !visible(el) || el.closest("[data-sidebar-right-tab]")?.dataset.sidebarRightTab !== captured.tabId) return false;
        const owner = ctx.sidebarRight.focusedTarget(el);
        return owner?.sessionId === captured.sessionId && owner.paneId === captured.paneId && owner.occurrence === captured.occurrence;
      };
      const browserAddress = captured => [...document.querySelectorAll("[data-sidebar-right-tab] form input")]
        .find(el => inPaneTarget(captured, el) && isNavigationInput(el));
      const hiddenTab = '[hidden], [inert], [aria-hidden="true"]';
      const visibleTabBodies = (sessionId, candidates) => {
        const byId = new Map(candidates.map(tab => [tab.tabId, tab]));
        const byTab = new Map();
        for (const el of document.querySelectorAll("[data-sidebar-right-tab], [data-dockkit-content]")) {
          const tabId = el.dataset.sidebarRightTab || el.dataset.dockkitContent;
          const tab = byId.get(tabId);
          // Inactive tabs can still have visible titles and mounted, hidden bodies.
          if (!tab || !visible(el) || el.closest(`[role="tab"], [data-dockkit-strip], [data-dockkit-float-title], ${hiddenTab}`)) continue;
          const ownerSession = ctx.sidebarRight.focusedTarget(el)?.sessionId
            ?? el.closest("[data-sidebar-right-session]")?.getAttribute("data-sidebar-right-session");
          if (ownerSession !== sessionId) continue;
          if (!byTab.has(tabId) || el.hasAttribute("data-dockkit-content")) byTab.set(tabId, { ...tab, el });
        }
        return [...byTab.values()];
      };
      const hasFilesExplorer = container => !!container.querySelector("[data-files-page], [data-files-navigator], [data-files-state], [data-files-entry][data-files-path], [data-files-path][title], [data-files-root]");
      const isFilePreview = tab => tab?.contentId?.startsWith("dsh-resource://file/");
      const resolveAddressTab = input => {
        const sessionId = mounted();
        if (!sessionId || activePanel()) return;
        const open = tabs();
        const origin = input?.target instanceof Element ? input.target : document.activeElement;
        const focused = ctx.sidebarRight.focusedTarget(origin);
        const focusedId = focused?.sessionId === sessionId ? focused.tabId : undefined;
        const activeId = ctx.sidebarRight.active()?.id;
        const rememberedRightId = !focusedId && !["conversation", "sidebar", "settings"].includes(area) && target?.sessionId === sessionId
          ? target.tabId
          : undefined;
        const preferredId = focusedId ?? rememberedRightId ?? activeId;
        const current = open.find(tab => tab.tabId === preferredId);
        if (isFilePreview(current)) {
          const visibleFile = visibleTabBodies(sessionId, [current])[0];
          if (visibleFile) return { ...visibleFile, addressKind: "file", origin };
        }
        if (current?.kind === "files") {
          const visibleFiles = visibleTabBodies(sessionId, [current])[0];
          if (visibleFiles && hasFilesExplorer(visibleFiles.el)) {
            return { ...visibleFiles, addressKind: "files", origin };
          }
          if (focusedId === current.tabId) return;
        }
        const browsers = visibleTabBodies(sessionId, open.filter(tab => tab.kind === "browser"));
        const rememberedBrowserId = area === "browser" && target?.sessionId === sessionId ? target.tabId : undefined;
        const browser = browsers.find(tab => tab.tabId === preferredId)
          ?? browsers.find(tab => tab.tabId === rememberedBrowserId)
          ?? toolHistory.find(sessionId, "browser", browsers, activeId);
        return browser && { ...browser, addressKind: "browser", origin };
      };
      const readEntryPath = (container, origin) => {
        const entry = origin instanceof Element && container.contains(origin)
          ? origin.closest("[data-files-entry][data-files-path]")
          : null;
        const marked = entry
          || container.querySelector('[data-files-entry][data-files-path][aria-current="true"], [data-files-entry][data-files-path] [aria-current="true"]')
            ?.closest("[data-files-entry][data-files-path]");
        if (!marked) return "";
        const rawPath = marked.getAttribute("data-files-path");
        const rootPath = marked.closest("[data-files-root]")?.getAttribute("data-files-root") || "";
        return resolveEntryPath(rawPath, rootPath);
      };
      const readFilesTabPath = (tab, origin) => {
        const entryPath = readEntryPath(tab.el, origin);
        if (entryPath) return entryPath;
        const headerPath = tab.el.querySelector("[data-files-page] [data-files-path]")?.getAttribute("title")
          || tab.el.querySelector("[data-files-root]")?.getAttribute("data-files-root")
          || "";
        return isAbsoluteFilePath(headerPath) ? headerPath : "";
      };
      const readFilePath = (tab, origin) => {
        if (origin instanceof Element && tab.el.contains(origin) && origin.closest("[data-files-entry][data-files-path]")) {
          const entryPath = readEntryPath(tab.el, origin);
          if (entryPath) return entryPath;
        }
        const metadata = ctx.resources.source(tab.contentId).getSnapshot().value;
        if (metadata?.absolutePath) return metadata.absolutePath;
        // During loading the built-in preview may already display an absolute path.
        const path = tab.el.querySelector("[data-textpreview-path]")?.title;
        return isAbsoluteFilePath(path) ? path : "";
      };
      const readBrowserUrl = container => {
        const webview = container.querySelector("webview[data-sidebar-browser-frame]");
        if (typeof webview?.getURL === "function") {
          try {
            const url = normalizeHttpUrl(webview.getURL());
            if (url) return url;
          } catch {}
        }
        // The address input is an editable draft, even when it contains a valid URL.
        const iframe = container.querySelector("iframe[data-sidebar-browser-frame]");
        const iframeUrl = normalizeHttpUrl(iframe?.getAttribute("src"));
        if (iframeUrl) return iframeUrl;
        return [...container.querySelectorAll("section p")].map(el => normalizeHttpUrl(el.textContent)).find(Boolean) || "";
      };
      // Preserve focus and selection inside <webview> or composer when async Clipboard API rejects.
      const writeClipboard = async text => {
        try {
          if (navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(text);
            return true;
          }
        } catch {}
        let copied = false;
        const onCopy = event => {
          if (!event.clipboardData) return;
          event.clipboardData.setData("text/plain", text);
          event.preventDefault();
          event.stopImmediatePropagation();
          copied = true;
        };
        document.addEventListener("copy", onCopy, true);
        try {
          return document.execCommand("copy") || copied;
        } catch {
          return false;
        } finally {
          document.removeEventListener("copy", onCopy, true);
        }
      };
      const copyCurrentAddress = async input => {
        if (!alive || !runtimeActive) return;
        const tab = resolveAddressTab(input);
        if (!tab) { tell(copy.noDocument, true, "warn"); return; }
        const isFile = tab.addressKind !== "browser";
        const address = tab.addressKind === "files"
          ? readFilesTabPath(tab, tab.origin)
          : isFile
            ? readFilePath(tab, tab.origin)
            : readBrowserUrl(tab.el);
        if (!address) { tell(isFile ? copy.noPath : copy.noUrl, true, "warn"); return; }
        const ok = await writeClipboard(address);
        if (!alive || !runtimeActive) return;
        if (ok) tell(isFile ? copy.copiedFile : formatCopiedUrlToast(address, copy), true, "success");
        else tell(copy.copyFailed, true, "warn");
      };
      const saveConfig = (candidate, expected) => {
        const result = validateConfig(candidate, copy);
        if (result.error) return result.error;
        try {
          if (localStorage.getItem(STORAGE_KEY) !== expected) return copy.changedElsewhere;
          const next = JSON.stringify(result.config);
          localStorage.setItem(STORAGE_KEY, next);
          raw = next; config = result.config; storageError = ""; prefix = "";
          if (!config.autoNavigate) cancelPending();
          navigationObserver?.refresh();
          publish();
        } catch { return copy.saveFailed; }
      };
      const currentTarget = () => target && ctx.sidebarRight.isTargetCurrent(target) ? target : ctx.sidebarRight.commandTarget(null);
      const openTool = (kind, create = false, revealed = false) => {
        if (!mounted()) throw new Error(copy.openSessionFirst);
        rememberActiveTool();
        const tool = kind === "browser" || kind === "terminal";
        const active = ctx.sidebarRight.active();
        if (!create && !revealed && ctx.sidebarRight.isExpanded() && active?.kind === kind) {
          cancelPending();
          ctx.sidebarRight.toggleExpanded();
          area = "conversation"; target = undefined;
          requestNavigation(undefined, true);
          return;
        }
        // A tool key recalls the current/recent tab (creating only when none
        // exists) and collapses the dock when pressed again on the visible kind.
        const existing = !create && toolHistory.find(mounted(), kind, orderedTabs(), active?.id);
        if (existing) {
          if (existing.tabId !== active?.id) ctx.sidebarRight.focus(existing.tabId);
          if (!ctx.sidebarRight.isExpanded()) ctx.sidebarRight.toggleExpanded();
        } else ctx.sidebarRight.openTab(kind, {});
        area = kind; target = ctx.sidebarRight.commandTarget(null);
        rememberActiveTool();
        if (tool && (!target?.tabId || ctx.sidebarRight.active()?.kind !== kind)) throw new Error(copy.toolNotReady);
        if (create && kind === "browser") {
          const input = browserAddress(target);
          if (input) {
            cancelPending(); manualNavigation = false;
            input.focus({ preventScroll: true }); input.select?.();
            navigationObserver?.refresh(); publish();
            return;
          }
          requestInput("browser", target);
          return;
        }
        if (create && kind === "terminal") {
          requestInput("terminal", target);
          return;
        }
        requestNavigation(tool ? target : undefined, true);
      };
      const closeTool = () => {
        cancelPending();
        const result = closeNavigationTool(ctx.sidebarRight, { sessionId: mounted(), area, scope: navigationScope, target });
        if (result !== "closed") throw new Error(result === "stale" ? copy.tabChanged : copy.selectTab);
        const next = ctx.sidebarRight.active();
        const expanded = ctx.sidebarRight.isExpanded();
        area = expanded && next ? next.kind : "conversation";
        target = expanded && next ? ctx.sidebarRight.commandTarget(null) : undefined;
        rememberActiveTool();
        // Closing is already an explicit navigation action. Keep that mode
        // even when automatic navigation is disabled in the user's settings.
        requestNavigation(undefined, true);
      };
      const enterContent = () => {
        cancelPending(); prefix = "";
        if (navigationScope) {
          const input = [...navigationScope.querySelectorAll('input, textarea, select, [contenteditable], [role="textbox"], [role="searchbox"], [role="combobox"]')]
            .find(element => visible(element) && !element.disabled && isNavigationInput(element));
          if (!input) return;
          input.focus({ preventScroll: true });
        } else if (area === "conversation" && activePanel()) {
          const input = [...(columns().conversation?.querySelectorAll('input, textarea, select, [contenteditable], [role="textbox"], [role="searchbox"], [role="combobox"]') || [])]
            .find(element => visible(element) && !element.disabled && isNavigationInput(element));
          if (!input) throw new Error(copy.noInput);
          input.focus({ preventScroll: true });
        } else if (area === "conversation") {
          const sessionId = mounted();
          const binding = sessionId && ctx.sessions.binding(sessionId);
          if (!binding) throw new Error(copy.noComposer);
          ctx.conversation.input.for(binding.ctx).focus();
        } else {
          if (area === "sidebar") throw new Error(copy.sidebarHint);
          const captured = currentTarget();
          if (!captured || !ctx.sidebarRight.isTargetCurrent(captured)) throw new Error(copy.panelChanged);
          // DSH has no public focus facade for these two components. This narrow
          // adapter only focuses an existing visible node; it never handles its keys.
          const inPane = el => inPaneTarget(captured, el);
          const selectors = area === "terminal" ? [".xterm textarea"]
            : area === "browser" ? ["[data-sidebar-browser-frame]", "[data-dockkit-pane] input"] : [];
          let element;
          for (const selector of selectors) {
            element = [...document.querySelectorAll(selector)].find(inPane);
            if (element) break;
          }
          if (!element) throw new Error(copy.clickToEnter);
          element.focus({ preventScroll: true });
        }
        manualNavigation = false;
        navigationObserver?.refresh();
        publish();
        if (navigating) throw new Error(copy.notReady);
      };
      const openSettings = () => {
        // sidebar.settings is a single slot. Its active shell owns the shared dialog store.
        const store = ctx.slots.entriesOfSlot("sidebar.settings")[0]?.store;
        const actions = store?.create?.()?.actions;
        if (typeof actions?.open !== "function") throw new Error(copy.settingsNotReady);
        cancelPending();
        actions.open();
      };
      const openGlobalPanel = panelId => {
        cancelPending();
        try { ctx.layout.selectPanel(panelId); }
        catch { throw new Error(panelId === "plugins" ? copy.noPlugins : copy.noSchedules); }
        area = "conversation"; target = undefined;
        requestNavigation(undefined, true);
      };
      const openPluginSettings = () => {
        cancelPending();
        const nav = ctx.get?.("pluginNavigation");
        if (typeof nav?.openBundle === "function") {
          nav.openBundle("dsh-shortcutter");
          area = "conversation"; target = undefined;
          requestNavigation(undefined, true);
          return;
        }
        openGlobalPanel("plugins");
      };
      const revealSession = message => {
        const prev = activePanel();
        if (prev) ctx.layout.selectPanel(null);
        if (!mounted()) {
          if (prev) ctx.layout.selectPanel(prev);
          throw new Error(message);
        }
        return prev;
      };
      const openSessionSearch = () => {
        cancelPending(); clearPrefixTimers();
        if (searchRequest) { searchDialog?.querySelector("input")?.focus(); return; }
        // A mounted Switcher consumes the request synchronously. Otherwise
        // use the workspace's own search, retaining our dialog on old hosts.
        const request = new Event("dsh-switcher:search", { cancelable: true });
        if (!window.dispatchEvent(request)) return;
        const native = document.querySelector('button[class*="_searchButton"] + input[class*="_searchInput"][maxlength="500"]')?.previousElementSibling
          || document.querySelector('button[class*="_searchButton"][aria-keyshortcuts][aria-label]:not([aria-expanded])');
        if (native && !native.disabled && visible(native)) { native.click(); return; }
        searchRequest = { id: ++serial, origin: document.activeElement, area, target, session: mounted(), panel: activePanel() };
        publish();
      };
      const closeSessionSearch = (restore = true) => {
        const saved = searchRequest;
        if (!saved) return;
        searchRequest = undefined;
        searchDialog?.close();
        if (restore && alive && document.hasFocus()) {
          const sameSurface = saved.session === mounted() && saved.panel === activePanel();
          area = sameSurface ? saved.area : "conversation";
          target = sameSurface && saved.target && ctx.sidebarRight.isTargetCurrent(saved.target) ? saved.target : undefined;
          manualNavigation = true;
          (sameSurface && visible(saved.origin) ? saved.origin : anchor)?.focus({ preventScroll: true });
        }
        navigationObserver?.refresh(); publish();
      };
      const currentSession = () => mounted() || sessionHistory[0];
      const openableSessions = () => openableSessionIds(ctx.sessions.list.getSnapshot(), ctx.workspaces.list.getSnapshot(), currentSession());
      const navigateSession = id => {
        area = "conversation"; target = undefined;
        requestNavigation(undefined, true, { selectSession: id, awaitSessionChange: mounted() !== id });
        try { ctx.uiWorkspace.openSession(id); }
        catch { cancelPending(); take(); tell(copy.openFailed); }
      };
      const sidebar = ctx.sidebarRight;
      const nativeFullscreen = ["isFullscreen", "enterFullscreen", "exitFullscreen"].every(name => typeof sidebar[name] === "function");
      // Older DSH builds only expose a toggle, so check the mounted panel before toggling.
      const legacyFullscreen = (opening = false) => [...document.querySelectorAll('[data-sidebar-right-panel="fullscreen"]')]
        .some(el => el.getAttribute("data-sidebar-right-session") === mounted() && (opening || visible(el)));
      const run = id => {
        if (!alive || !runtimeActive) return;
        // A command consumes the guide. Its asynchronous tab/session/focus
        // handoff stays quiet, because passive navigation never previews keys.
        try {
          prefix = ""; hints = false; clearHint();
          // Leaving settings is explicit navigation, through the host's public
          // modal close helper; ordinary mode changes never close a layer.
          if (id === "previous") {
            // Resolve before leaving the current surface. The last visit can have
            // been archived, deleted, or moved out of the main session list.
            const current = currentSession(), available = openableSessions();
            const previous = sessionHistory.find(item => item !== current && available.has(item));
            if (!previous) throw new Error(copy.noPrevious);
            if (navigationScope) closeTopModal(document);
            navigateSession(previous);
            publish();
            return;
          }
          const fromModal = !!navigationScope;
          if (navigationScope && !["enter", "settings", "closeTab"].includes(id)) closeTopModal(document);
          if (id === "enter") enterContent();
          else if (id === "searchSessions") openSessionSearch();
          else if (id === "closeTab") {
            if (navigationScope) {
              cancelPending(); closeTopModal(document); requestNavigation(undefined, true);
            } else if (activePanel()) {
              cancelPending(); ctx.layout.selectPanel(null);
              area = "conversation"; target = undefined; requestNavigation(undefined, true);
            } else closeTool();
          }
          else if (id === "newSession") {
            const prevSession = mounted();
            const reusableBlank = !!prevSession && !!ctx.sessions.list?.getSnapshot?.()?.byId?.[prevSession]?.blank;
            area = "conversation"; target = undefined;
            requestInput("conversation", undefined, { awaitSessionChange: !!prevSession && !reusableBlank });
            ctx.uiWorkspace.startSession();
          }
          else if (id === "sidebar") {
            const opening = columns().frame?.hasAttribute("data-sidebar-collapsed");
            ctx.layout.toggleSidebar(); area = opening ? "sidebar" : "conversation"; target = undefined; requestNavigation();
          }
          else if (id === "conversation") {
            if (nativeFullscreen) {
              if (sidebar.isFullscreen()) sidebar.exitFullscreen();
            } else if (sidebar.isExpanded() && legacyFullscreen()) {
              const captured = currentTarget();
              if (captured) sidebar.toggleFullscreen(captured);
            }
            ctx.layout.selectPanel(null); area = "conversation"; target = undefined; requestNavigation();
          }
          else if (id === "plugins" || id === "schedules") openGlobalPanel(id);
          else if (id === "right") {
            revealSession(copy.needsSession);
            ctx.sidebarRight.toggleExpanded();
            area = ctx.sidebarRight.isExpanded() ? ctx.sidebarRight.active()?.kind || "right" : "conversation";
            target = ctx.sidebarRight.commandTarget(null); requestNavigation();
          } else if (["files", "browser", "terminal"].includes(id)) {
            const fromPanel = revealSession(copy.openSessionFirst);
            openTool(id, false, fromModal || !!fromPanel);
          } else if (id === "newBrowser" || id === "newTerminal") {
            revealSession(copy.openSessionFirst);
            openTool(id === "newBrowser" ? "browser" : "terminal", true);
          } else if (id === "fullscreen") {
            const prev = revealSession(copy.needsSession);
            let captured = currentTarget();
            if (captured?.host === "float") {
              if (prev) ctx.layout.selectPanel(prev);
              throw new Error(copy.floating);
            }
            const opening = !sidebar.isExpanded();
            if (!opening && (!captured || !sidebar.isTargetCurrent(captured))) throw new Error(copy.panelChanged);
            if (nativeFullscreen) {
              // Entering expands and seeds a collapsed panel in one host operation.
              // Leaving automatic fullscreen on a narrow window collapses it.
              if (sidebar.isFullscreen()) sidebar.exitFullscreen();
              else sidebar.enterFullscreen();
              captured = sidebar.commandTarget(null);
            } else {
              if (opening) {
                sidebar.toggleExpanded();
                captured = sidebar.commandTarget(null);
                if (!captured || !sidebar.isTargetCurrent(captured)) throw new Error(copy.panelChanged);
              }
              if (!opening || !legacyFullscreen(opening)) sidebar.toggleFullscreen(captured);
            }
            const expanded = sidebar.isExpanded();
            area = expanded ? tabs().find(t => t.tabId === captured?.tabId)?.kind || "right" : "conversation";
            target = expanded ? captured : undefined; requestNavigation(target, true);
          } else if (id === "nextTab" || id === "previousTab") {
            const prev = activePanel();
            if (prev) ctx.layout.selectPanel(null);
            const list = orderedTabs();
            if (list.length < 2) {
              if (prev) ctx.layout.selectPanel(prev);
              throw new Error(copy.oneTool);
            }
            const next = list[cycleIndex(list.length, list.findIndex(t => t.tabId === ctx.sidebarRight.active()?.id), id === "nextTab" ? 1 : -1)];
            ctx.sidebarRight.focus(next.tabId);
            if (!ctx.sidebarRight.isExpanded()) ctx.sidebarRight.toggleExpanded();
            rememberActiveTool();
            area = next.kind; target = ctx.sidebarRight.commandTarget(null); requestNavigation(target, true);
          } else if (id.startsWith("tab:")) {
            const index = Number(id.slice(4));
            const prev = revealSession(copy.switchRequiresSession);
            const list = orderedTabs();
            const chosen = list[index];
            if (!chosen) {
              if (prev) ctx.layout.selectPanel(prev);
              throw new Error(list.length ? formatMessage(copy.toolCount, { count: list.length }) : copy.noTools);
            }
            if (chosen.tabId !== ctx.sidebarRight.active()?.id) ctx.sidebarRight.focus(chosen.tabId);
            if (!ctx.sidebarRight.isExpanded()) ctx.sidebarRight.toggleExpanded();
            rememberActiveTool();
            area = chosen.kind; target = ctx.sidebarRight.commandTarget(null); requestNavigation(target, true);
          } else if (id === "settings") openSettings();
          else if (id === "pluginSettings") openPluginSettings();
          publish();
        } catch (error) {
          const text = error instanceof Error
            ? (/no session surface is mounted/.test(error.message) ? copy.retryTool : error.message)
            : copy.actionFailed;
          tell(text);
        }
      };
      const toastIcon = tone => tone === "success"
        ? h("span", { className: "sc-notice-badge", "aria-hidden": true },
            h("svg", { className: "sc-notice-svg", viewBox: "0 0 16 16", fill: "none" },
              h("path", { className: "sc-notice-check", d: "M4.2 8.3l2.5 2.5 5.1-5.4" })))
        : tone === "warn"
          ? h("span", { className: "sc-notice-badge", "aria-hidden": true },
              h("svg", { className: "sc-notice-svg", viewBox: "0 0 16 16", fill: "none" },
                h("path", { className: "sc-notice-mark", d: "M8 4.6v4.1M8 11.3v.2" })))
          : null;
      const formatKeyCap = key => key === "Space" ? "space" : key === "Shift+Tab" ? "⇧ Tab" : key;
      const keyCaps = sequence => sequence ? sequence.split(" ").map((key, i) => h("kbd", { key: i }, formatKeyCap(key))) : h("span", { className: "sc-muted" }, copy.unbound);
      const surfaceArea = () => navigationScope ? "settings" : area === "conversation" && activePanel() ? activePanel() : area;
      const surfaceLabel = () => copy.areas[surfaceArea()] || (activePanel() ? copy.page : copy.areas.right);

      function SessionSearch({ request }) {
        const list = React.useSyncExternalStore(fn => ctx.sessions.list.subscribe(fn), () => ctx.sessions.list.getSnapshot());
        const workspaces = React.useSyncExternalStore(fn => ctx.workspaces.list.subscribe(fn), () => ctx.workspaces.list.getSnapshot());
        const store = sessionStatus;
        const statuses = React.useSyncExternalStore(React.useCallback(fn => store?.subscribe(fn) ?? (() => {}), [store]), () => store?.getSnapshot());
        const readingReady = React.useSyncExternalStore(React.useCallback(fn => store?.readingReady.subscribe(fn) ?? (() => {}), [store]), () => store?.readingReady.getSnapshot() ?? false);
        const [query, setQuery] = React.useState("");
        const [filter, setFilter] = React.useState("all");
        const [selectedId, setSelectedId] = React.useState();
        const [unavailable, setUnavailable] = React.useState(false);
        const dialogRef = React.useRef(null), inputRef = React.useRef(null), closeRef = React.useRef(null), composing = React.useRef(false);
        const current = currentSession();
        const search = React.useMemo(() => indexSessionRows(sessionSearchRows(list, workspaces, { current, history: sessionHistory, copy })), [list, workspaces, current, sessionHistory, copy]);
        const hits = React.useMemo(() => search(query), [search, query]);
        const activeFilter = store && (filter !== "unread" || readingReady) ? filter : "all";
        const matches = activeFilter === "all" ? hits : hits.filter(row => {
          const status = statuses?.get(row.id);
          return activeFilter === "pending" ? !!status?.pendingInteraction : readingReady && status?.completionUnread;
        });
        const rows = matches.slice(0, 100);
        const selected = rows.find(row => row.id === selectedId) || rows[0];
        const loading = list.phase !== "ready" || workspaces.phase !== "ready";
        const close = () => { if (searchRequest === request) closeSessionSearch(); };
        React.useLayoutEffect(() => {
          const dialog = dialogRef.current;
          searchDialog = dialog;
          dialog.showModal();
          inputRef.current.focus({ preventScroll: true });
          navigationObserver?.refresh();
          return () => {
            dialog.close();
            if (searchDialog === dialog) searchDialog = undefined;
          };
        }, []);
        React.useEffect(() => {
          dialogRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
        }, [selected?.id]);
        const choose = id => {
          // Recheck the authoritative lists at activation: a row can be archived
          // or removed between rendering and the user's Enter/click.
          if (!openableSessions().has(id)) { setUnavailable(true); return; }
          closeSessionSearch(false);
          navigateSession(id);
          publish();
        };
        const onKeyDown = event => {
          if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || composing.current
            || event.metaKey || event.ctrlKey || event.altKey) return;
          if (event.key === "Tab") {
            event.preventDefault(); event.stopPropagation();
            const controls = [inputRef.current, dialogRef.current.querySelector('input[type="radio"]:checked'), closeRef.current].filter(Boolean);
            const index = controls.indexOf(event.target);
            controls[(index + (event.shiftKey ? -1 : 1) + controls.length) % controls.length].focus({ preventScroll: true });
            return;
          }
          if (event.shiftKey) return;
          if (event.key === "Escape") {
            event.preventDefault(); event.stopPropagation(); close();
          } else if ((event.target === inputRef.current || event.target.type === "radio") && ["ArrowDown", "ArrowUp", "Enter"].includes(event.key)) {
            event.preventDefault(); event.stopPropagation();
            if (event.key === "Enter") { if (!event.repeat && selected) choose(selected.id); }
            else if (rows.length) {
              inputRef.current.focus({ preventScroll: true });
              const index = rows.findIndex(row => row.id === selected?.id);
              setSelectedId(rows[Math.max(0, Math.min(rows.length - 1, index + (event.key === "ArrowDown" ? 1 : -1)))].id);
            }
          }
        };
        return createPortal(h("dialog", { ref: dialogRef, className: "sc-root sc-dialog sc-session-search", "aria-label": copy.search, "aria-modal": true,
          onKeyDown, onClose: close,
          onCancel: event => { event.preventDefault(); if (!composing.current) close(); },
          onClick: event => {
            if (event.target !== event.currentTarget) return;
            const rect = event.currentTarget.getBoundingClientRect();
            if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) close();
          } },
          h("header", { className: "sc-search-header" },
            h("input", { ref: inputRef, type: "text", role: "combobox", "aria-label": copy.searchLabel, "aria-autocomplete": "list", "aria-expanded": true,
              "aria-controls": "sc-session-results", "aria-activedescendant": selected ? `sc-session-result-${selected.id}` : undefined,
              placeholder: copy.searchPlaceholder, value: query, autoComplete: "off", spellCheck: false,
              onCompositionStart: () => { composing.current = true; }, onCompositionEnd: () => { composing.current = false; },
              onChange: event => { setQuery(event.target.value); setSelectedId(undefined); setUnavailable(false); } }),
            h("button", { ref: closeRef, type: "button", "aria-label": copy.closeSearch, onClick: close }, "×")),
          store && h("div", { className: "sc-search-filters", role: "radiogroup", "aria-label": copy.filter },
            [["all", copy.all], ["pending", copy.pending], ["unread", copy.unread]].map(([value, label]) =>
              h("label", { key: value, title: value === "unread" && !readingReady ? copy.unreadUnavailable : undefined },
                h("input", { type: "radio", name: "sc-session-filter", value, checked: activeFilter === value, disabled: value === "unread" && !readingReady,
                onChange: () => { setFilter(value); setSelectedId(undefined); setUnavailable(false); } }), h("span", null, label)))),
          h("p", { className: "sc-search-status", role: "status" }, unavailable ? copy.unavailableSession : (loading ? copy.loading : matches.length
            ? `${query.trim() ? copy.results : copy.recentFirst} · ${matches.length === 1 ? copy.oneSession : formatMessage(copy.sessionCount, { count: matches.length })}${matches.length > rows.length ? copy.limitResults : ""}`
            : query.trim() ? copy.noMatches : activeFilter === "pending" ? copy.noPending : activeFilter === "unread" ? copy.noUnread : copy.noSessions)),
          h("div", { id: "sc-session-results", className: "sc-search-results", role: "listbox", "aria-label": copy.searchResults, "aria-busy": loading },
            rows.map(row => {
              const status = statuses?.get(row.id);
              const pending = status?.pendingInteraction;
              return h("button", { key: row.id, id: `sc-session-result-${row.id}`, type: "button", className: "sc-search-result", role: "option",
              "data-sc-workspace-match": row.workspaceMatch,
              "aria-selected": row.id === selected?.id, tabIndex: -1, title: `${row.title}\n${row.workspace}`, onPointerDown: event => event.preventDefault(), onClick: () => choose(row.id) },
              h("span", { className: "sc-search-text" }, h("strong", null, row.title), h("small", null, row.workspace)),
              pending && h("span", { className: "sc-search-pending" }, copy.pendingLabels[pending.kind] || copy.pending),
              readingReady && status?.completionUnread && h("span", { className: "sc-search-unread" }, copy.unread),
              h("span", { className: "sc-muted" }, row.current ? copy.current : row.recent ? copy.recent : ""));
            })),
          h("footer", { className: "sc-search-footer" }, h("span", null, keyCaps("↑ ↓"), copy.select), h("span", null, keyCaps("Enter"), copy.open), h("span", null, keyCaps("Esc"), copy.back))), document.body);
      }

      function FocusCue() {
        const [cue, setCue] = React.useState(null);
        React.useEffect(() => {
          let frameId = 0, stopped = false, observed = [];
          const update = next => setCue(previous => JSON.stringify(previous) === JSON.stringify(next) ? previous : next);
          const measure = () => {
            frameId = 0;
            if (stopped) return;
            if (!navigating || document.hidden || !document.hasFocus()) {
              resize.disconnect(); observed = []; update(null); return;
            }
            const layout = columns(), scope = navigationScope, right = !scope && !["conversation", "sidebar"].includes(area);
            let element = scope || layout[area];
            const captured = right && currentTarget();
            if (captured && ctx.sidebarRight.isExpanded()) {
              element = [...document.querySelectorAll("[data-dockkit-pane]")].find(el =>
                el.getAttribute("data-dockkit-pane") === captured.paneId
                && el.closest("[data-sidebar-right-session]")?.getAttribute("data-sidebar-right-session") === captured.sessionId);
            }
            const nextObserved = [...new Set([layout.frame, layout.sidebar, layout.conversation, layout.right, element].filter(Boolean))];
            if (nextObserved.length !== observed.length || nextObserved.some((el, i) => el !== observed[i])) {
              resize.disconnect(); observed = nextObserved; observed.forEach(el => resize.observe(el));
            }
            if (!navigating || document.hidden || !document.hasFocus() || !visible(element)
              || (right && !ctx.sidebarRight.isExpanded())
              || (!scope && !right && layout.frame?.hasAttribute("data-rightbar-fullscreen"))
              || (!scope && area === "sidebar" && layout.frame?.hasAttribute("data-sidebar-collapsed"))) { update(null); return; }
            const rect = element.getBoundingClientRect();
            const left = Math.max(0, rect.left), top = Math.max(0, rect.top), width = Math.min(innerWidth, rect.right) - left;
            if (width < 48 || rect.bottom <= top || top >= innerHeight) { update(null); return; }
            // The quiet corner. Where the panel meets the window's rounded
            // corner, sit 1.5px further in; when host chrome (a tab pill or
            // button) starts right beside the usual spot, tuck into the corner.
            const crowded = [[14, 14], [8, 14], [14, 8]].some(([dx, dy]) =>
              document.elementFromPoint(left + dx, top + dy)?.closest?.('[role="tab"], button, a[href], input, [role="button"]'));
            const inset = left <= 0.5 && top <= 0.5 ? 7.5 : crowded ? 3 : 6;
            const cueArea = surfaceArea();
            update({ key: `${mounted() || activePanel() || ""}:${scope ? "settings" : right ? captured?.paneId : cueArea}`, area: cueArea, left, top, width, inset });
          };
          const schedule = () => { if (!stopped && !frameId) frameId = requestAnimationFrame(measure); };
          const resize = new ResizeObserver(schedule);
          const markers = 'dialog, [aria-modal="true"], [data-dockkit-pane], [data-sidebar-right-panel], [data-rightbar-col]';
          const mutations = new MutationObserver(records => {
            if (records.some(record => !own(record.target) && (record.type === "attributes"
              || [...record.addedNodes, ...record.removedNodes].some(node => node instanceof Element && !own(node)
                && (node.matches(markers) || node.querySelector(markers)))))) schedule();
          });
          mutations.observe(document.body, { subtree: true, childList: true, attributes: true,
            attributeFilter: ["open", "aria-modal", "data-sidebar-collapsed", "data-rightbar-fullscreen", "data-sidebar-right-open", "data-sidebar-right-panel"] });
          const off = subscribe(schedule);
          window.addEventListener("resize", schedule);
          window.addEventListener("focus", schedule);
          window.addEventListener("blur", schedule);
          document.addEventListener("visibilitychange", schedule);
          schedule();
          return () => {
            stopped = true; cancelAnimationFrame(frameId); resize.disconnect(); mutations.disconnect(); off();
            window.removeEventListener("resize", schedule); window.removeEventListener("focus", schedule); window.removeEventListener("blur", schedule);
            document.removeEventListener("visibilitychange", schedule);
          };
        }, []);
        return navigating && cue && h("div", { key: cue.key, className: "sc-focus-cue", "aria-hidden": true, "data-sc-focus-area": cue.area,
          style: { left: cue.left, top: cue.top, width: cue.width, height: Math.max(12, cue.inset + 5), "--sc-cue-inset": `${cue.inset}px` } });
      }

      function TabBadges() {
        const [badges, setBadges] = React.useState([]);
        React.useLayoutEffect(() => {
          let frameId = 0, stopped = false;
          const syncBadges = () => {
            frameId = 0;
            if (stopped) return;
            if (!navigating || prefix !== "g" || navigationScope || activePanel() || !ctx.sidebarRight.isExpanded() || document.hidden || !document.hasFocus()) {
              setBadges(prev => prev.length ? [] : prev);
              return;
            }
            const session = mounted();
            const tabEls = [...document.querySelectorAll('[role="tab"][data-dockkit-tab]')]
              .filter(el => visible(el) && el.closest("[data-sidebar-right-session]")?.getAttribute("data-sidebar-right-session") === session);
            const byId = new Map(tabEls.map(el => [el.getAttribute("data-dockkit-tab"), el]));
            const next = orderToolTabs(tabs(), [...byId.keys()]).slice(0, 9).map((tab, index) => {
              const digit = String(index + 1);
              if (COMMANDS.some(c => config.bindings[c.id] === `g ${digit}`)) return null;
              const el = byId.get(tab.tabId);
              if (!el) return null;
              const rect = el.getBoundingClientRect();
              if (rect.width <= 0 || rect.height <= 0) return null;
              return { key: tab.tabId, digit, left: Math.round(Math.max(2, rect.left + 2)), top: Math.round(Math.max(2, rect.top - 5)) };
            }).filter(Boolean);
            setBadges(prev => JSON.stringify(prev) === JSON.stringify(next) ? prev : next);
          };
          const schedule = () => { if (!stopped && !frameId) frameId = requestAnimationFrame(syncBadges); };
          const tabMutations = new MutationObserver(records => {
            if (records.some(record => !own(record.target))) schedule();
          });
          tabMutations.observe(document.body, { subtree: true, childList: true, attributes: true,
            attributeFilter: ["aria-selected", "data-sidebar-right-open", "data-rightbar-fullscreen"] });
          const off = subscribe(schedule);
          window.addEventListener("resize", schedule);
          document.addEventListener("scroll", schedule, true);
          syncBadges();
          return () => {
            stopped = true; cancelAnimationFrame(frameId); tabMutations.disconnect(); off();
            window.removeEventListener("resize", schedule);
            document.removeEventListener("scroll", schedule, true);
          };
        }, []);
        return badges.length > 0 && h("div", { className: "sc-tab-badges", "aria-hidden": true },
          badges.map(b => h("kbd", { key: b.key, className: "sc-tab-badge", "data-sc-tab-badge": b.digit,
            style: { left: b.left, top: b.top } }, b.digit)));
      }

      function Preferences(props) {
        React.useSyncExternalStore(subscribe, () => revision);
        React.useSyncExternalStore(fn => ctx.shortcuts.catalog.subscribe(fn), () => ctx.shortcuts.catalog.getSnapshot());
        const [draft, setDraft] = React.useState(() => structuredClone(config));
        const [expected, setExpected] = React.useState(raw);
        const [message, setMessage] = React.useState(storageError);
        const [recording, setRecording] = React.useState(false);
        const [candidate, setCandidate] = React.useState();
        const [nativeMessage, setNativeMessage] = React.useState("");
        const [busy, setBusy] = React.useState(false);
        React.useEffect(() => {
          setMessage(storageError);
          setNativeMessage("");
        }, [copy]);
        React.useEffect(() => {
          if (!splitsActive) return;
          setCandidate(undefined);
          setNativeMessage("");
        }, [splitsActive]);
        const capture = React.useRef(null), heldBinding = React.useRef(), recordingToken = React.useRef(0), nativeRevision = React.useRef();
        const preferencesLive = React.useRef(false), savingNative = React.useRef(false);
        React.useEffect(() => {
          preferencesLive.current = true;
          let live = true;
          const stop = () => {
            heldBinding.current = undefined;
            recordingToken.current++;
            if (live) setRecording(false);
            return ctx.shortcuts.recording(false).catch(() => {});
          };
          stopRecording = stop;
          return () => { live = false; preferencesLive.current = false; stop(); stopRecording = () => {}; };
        }, []);
        React.useEffect(() => { if (recording) capture.current?.focus(); }, [recording]);
        if (props?.view === "summary") return null;
        const start = async () => {
          const token = ++recordingToken.current;
          setNativeMessage(""); setCandidate(undefined);
          nativeRevision.current = ctx.shortcuts.config.getSnapshot().revision;
          try {
            await ctx.shortcuts.recording(true);
            if (token !== recordingToken.current || !alive) { await ctx.shortcuts.recording(false); return; }
            setRecording(true);
          } catch { setNativeMessage(copy.recordFailed); }
        };
        const describeNative = binding => {
          try {
            const described = ctx.shortcuts.describeBinding(binding);
            const conflicts = described.conflicts.filter(other => other !== RETURN_ID);
            if (described.issue || conflicts.length) {
              setNativeMessage(conflicts.length ? copy.taken : copy.notAllowed);
              return;
            }
            return described;
          } catch { setNativeMessage(copy.unknownKey); }
        };
        const finishRecording = binding => {
          heldBinding.current = undefined;
          const described = describeNative(binding);
          if (described) { setCandidate(described); setNativeMessage(""); stopRecording(); }
        };
        const record = event => {
          if (!recording) return;
          event.preventDefault(); event.stopPropagation();
          if (event.repeat || event.isComposing || event.nativeEvent?.isComposing || /^(Meta|Control|Shift|Alt)/.test(event.code)) return;
          if ((event.key === "Escape" || event.code === "Escape") && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) {
            stopRecording(); setNativeMessage(copy.cancelled); return;
          }
          if (!event.metaKey && !event.ctrlKey && !event.altKey) { setNativeMessage(copy.modifier); return; }
          const modifiers = [];
          if (event.metaKey) modifiers.push("primary");
          if (event.ctrlKey) modifiers.push("control");
          if (event.altKey) modifiers.push("alt");
          if (event.shiftKey) modifiers.push("shift");
          const held = heldBinding.current;
          if (held && held.code !== event.code && sameBinding(held, { code: held.code, modifiers }))
            finishRecording({ ...held, secondCode: event.code });
          else heldBinding.current = { code: event.code, modifiers };
        };
        const release = event => {
          const held = heldBinding.current;
          if (held && (event.code === held.code || /^(Meta|Control|Shift|Alt)/.test(event.code))) {
            event.preventDefault(); event.stopPropagation(); finishRecording(held);
          }
        };
        const applyNative = async (operation, freshRevision = false) => {
          if (savingNative.current) return;
          const expectedRevision = freshRevision ? ctx.shortcuts.config.getSnapshot().revision : nativeRevision.current;
          savingNative.current = true;
          setBusy(true); setNativeMessage("");
          try {
            await stopRecording();
            if (!alive || !preferencesLive.current) return;
            const result = await ctx.shortcuts.edit(operation, expectedRevision);
            if (!alive || !preferencesLive.current) return;
            if (result.status === "saved") { setCandidate(undefined); setNativeMessage(copy.nativeSaved); }
            else setNativeMessage(result.status === "stale" ? copy.nativeChanged : result.status === "conflict" ? copy.nativeConflict : copy.nativeFailed);
          } catch {
            if (alive && preferencesLive.current) setNativeMessage(copy.nativeFailed);
          } finally {
            savingNative.current = false;
            if (alive && preferencesLive.current) setBusy(false);
          }
        };
        const selectPreset = async preset => {
          if (savingNative.current) return;
          await stopRecording();
          setCandidate(undefined);
          if (!preset.reset && !describeNative(preset.binding)) return;
          await applyNative(preset.reset ? { type: "reset", id: RETURN_ID } : { type: "set", id: RETURN_ID, binding: preset.binding }, true);
        };
        const save = () => {
          const error = saveConfig(draft, expected);
          if (error) setMessage(error);
          else { setExpected(raw); setDraft(structuredClone(config)); setMessage(copy.saved); }
        };
        const row = returnRow();
        const state = splitsActive ? "" : !row ? copy.notRegistered : !row.binding ? "" : row.conflicts?.length ? copy.disabled : row.issue ? copy.unavailable : "";
        const copyRow = copyUrlRow();
        const copyState = splitsActive ? "" : !copyRow ? copy.notRegistered : !copyRow.binding ? "" : copyRow.conflicts?.length ? copy.disabled : copyRow.issue ? copy.unavailable : "";
        const matchedPreset = row?.binding && RETURN_PRESETS.find(preset => sameBinding(row.binding, preset.binding))?.key;
        const commandEscape = !splitsActive && !row?.binding?.secondCode && row?.binding?.code === "Escape" && row.binding.modifiers?.length === 1 && ["meta", "primary"].includes(row.binding.modifiers[0]);
        const groups = Object.keys(copy.groups);
        // A user can begin editing before navigation to the settings page settles.
        return h("section", { className: "sc-preferences", "aria-label": copy.settings, onFocusCapture: cancelPending },
          h("div", { className: "sc-settings-body" },
            splitsActive && h("div", { className: "sc-paused-banner", role: "status", "data-sc-splits-paused": "" },
              h("span", { className: "sc-paused-dot", "aria-hidden": true }),
              h("p", null, copy.splitsPaused)),
            h("section", { className: "sc-preference-section" },
              h("h3", null, copy.returnMode),
              h("p", null, copy.returnDescription),
              h("div", { className: "sc-native-row" },
                h("span", { className: "sc-native-key", "data-sc-return": RETURN_ID }, row?.binding ? row.keys.join(" ") : splitsActive ? copy.paused : copy.unbound),
                RETURN_PRESETS.map(preset => h("button", { type: "button", key: preset.key, "aria-pressed": !splitsActive && !recording && !candidate && matchedPreset === preset.key, onClick: () => selectPreset(preset), disabled: busy || !row || splitsActive }, preset.reset ? copy.defaultReturn : "⌃ Esc")),
                h("button", { type: "button", "aria-pressed": !splitsActive && (recording || !!candidate || (!!row?.binding && !matchedPreset)), onClick: start, disabled: busy || recording || !row || splitsActive }, copy.custom),
                state && h("span", { className: "sc-muted" }, state)),
              commandEscape && h("p", { className: "sc-muted", "data-sc-system-note": "" },
                copy.gameOverlay),
              recording && h("input", { ref: capture, className: "sc-capture", readOnly: true, value: "", placeholder: copy.recordHint, "aria-label": copy.record,
                onKeyDown: record, onKeyUp: release, onBlur: () => { heldBinding.current = undefined; } }),
              candidate && h("div", { className: "sc-native-row" },
                h("span", null, copy.newBinding, " ", candidate.keys.join(" ")),
                h("button", { type: "button", disabled: busy, onClick: () => candidate && applyNative({ type: "set", id: RETURN_ID, binding: candidate.binding }) }, copy.saveBinding),
                h("button", { type: "button", disabled: busy, onClick: () => { setCandidate(undefined); setNativeMessage(""); } }, copy.cancel)),
              h("p", { className: "sc-status", role: "status" }, nativeMessage)),
            h("section", { className: "sc-preference-section" },
              h("h3", null, copy.copyTitle),
              h("p", null, copy.copyDescription),
              h("div", { className: "sc-native-row" },
                h("span", { className: "sc-native-key", "data-sc-copy-url": COPY_URL_ID }, copyRow?.binding ? copyRow.keys.join(" ") : splitsActive ? copy.paused : copy.unbound),
                copyState && h("span", { className: "sc-muted" }, copyState))),
            h("section", { className: "sc-preference-section" },
              h("h3", null, copy.activation),
              h("label", { className: "sc-check" },
                h("input", { type: "checkbox", checked: draft.autoNavigate, onChange: e => setDraft({ ...draft, autoNavigate: e.target.checked }) }),
                h("span", null, copy.autoNavigate))),
            h("section", { className: "sc-preference-section" },
              h("div", { className: "sc-section-heading" },
                h("div", null,
                  h("h3", null, copy.shortcuts),
                  h("p", null, copy.shortcutHelp)),
                h("button", { type: "button", onClick: () => setDraft({ ...draft, bindings: defaultConfig().bindings }) }, copy.reset)),
              h("div", { className: "sc-binding-groups" }, groups.map(group => h("div", { className: "sc-binding-group", key: group },
                h("div", { className: "sc-group-title" }, copy.groups[group]),
                h("div", { className: "sc-binding-grid" }, COMMANDS.filter(c => c.group === group).map(command => h("label", { className: "sc-binding-row", key: command.id },
                  h("span", null, copy.commands[command.id]),
                  h("input", { "aria-label": copy.commands[command.id], value: draft.bindings[command.id], placeholder: copy.unbound, maxLength: 16, spellCheck: false, autoCapitalize: "off", autoComplete: "off", onChange: e => setDraft({ ...draft, bindings: { ...draft.bindings, [command.id]: e.target.value } }) }))))
              ))))),
          h("footer", { className: "sc-preferences-footer" }, h("p", { role: "status", className: "sc-status" }, message), h("button", { type: "button", className: "sc-primary", onClick: save, disabled: !!recording || busy }, copy.save)));
      }

      function Panel() {
        React.useSyncExternalStore(subscribe, () => revision);
        React.useSyncExternalStore(fn => ctx.shortcuts.catalog.subscribe(fn), () => ctx.shortcuts.catalog.getSnapshot());
        const token = pending?.id, sessionId = mounted(), currentTab = ctx.sidebarRight.active();
        const terminalTab = pending && currentTab?.kind === "terminal" && ctx.sidebarRight.isExpanded() ? currentTab : undefined;
        const model = React.useMemo(() => terminalTab && ctx.webTerminals.view(sessionId, terminalTab.id, terminalTab.contentId), [sessionId, terminalTab?.id, terminalTab?.contentId]);
        const state = React.useSyncExternalStore(fn => model ? model.state.subscribe(fn) : () => {}, () => model?.state.getSnapshot());
        const session = pending && sessionId ? ctx.sessions.binding(sessionId)?.session : undefined;
        const subscribeSession = React.useCallback(fn => session ? session.subscribe(fn) : () => {}, [session]);
        const openState = React.useSyncExternalStore(subscribeSession, () => session?.getSnapshot().openState);
        const [committed, setCommitted] = React.useState();
        React.useEffect(() => {
          if (!runtimeActive || !pending || pending.id !== token) return;
          if (pending.awaitSessionChange) {
            if (mounted() && (pending.selectSession ? mounted() === pending.selectSession : mounted() !== pending.session)) {
              pending = { ...pending, session: mounted(), awaitSessionChange: false };
            } else return;
          }
          if (pending.session !== mounted()) {
            if (pending.enter === "conversation" && mounted()) pending = { ...pending, session: mounted() };
            else { cancelPending(); return; }
          }
          if (pending.enter === "browser") {
            const context = navigationContext();
            if (!pending.toolTarget || !ctx.sidebarRight.isTargetCurrent(pending.toolTarget)
              || currentTab?.id !== pending.toolTarget.tabId
              || context.scope || ["menu", "modal", "inactive", "composition"].includes(context.reason)) {
              cancelPending(); return;
            }
            const input = browserAddress(pending.toolTarget);
            if (!input) return;
            cancelPending(); manualNavigation = false;
            input.focus({ preventScroll: true }); input.select?.();
            navigationObserver?.refresh(); publish();
            return;
          }
          if (pending.toolTarget) {
            const context = navigationContext(), focused = ctx.sidebarRight.focusedTarget(context.active);
            // Retained terminal state can be writable before its lazy view has
            // mounted. Wait for that view, then a commit, so its own autofocus
            // finishes before this single return-to-navigation handoff.
            const contentReady = !model || [...document.querySelectorAll('.xterm textarea')].some(element => {
              const owner = ctx.sidebarRight.focusedTarget(element);
              return visible(element) && owner?.sessionId === pending.session
                && owner?.tabId === pending.toolTarget.tabId && owner?.occurrence === pending.toolTarget.occurrence;
            });
            const status = toolHandoffStatus({ request: pending.toolTarget, sessionId: mounted(), activeTabId: currentTab?.id,
              current: ctx.sidebarRight.isTargetCurrent(pending.toolTarget), reason: context.reason,
              ownsFocus: focused?.tabId === pending.toolTarget.tabId && focused?.sessionId === pending.session,
              idleFocus: context.active === document.body || own(context.active), originFocus: context.active === pending.origin,
              editingHeader: isNavigationInput(context.active) && !!context.active.closest('[data-dockkit-strip], [data-dockkit-float-grip]'),
              contentReady,
              terminalState: model ? state || { writable: false } : undefined });
            if (status === "cancel" || context.scope) { cancelPending(); return; }
            if (status === "wait") return;
          }
          if (pending.enter === "terminal") {
            if (model && !state?.writable) {
              if (["closed", "failed"].includes(state?.phase) || state?.info?.state === "exited") cancelPending();
              return;
            }
            if (committed !== token) { setCommitted(token); return; }
            const textarea = [...document.querySelectorAll(".xterm textarea")].find(el => inPaneTarget(pending.toolTarget, el));
            if (!textarea) return;
            cancelPending(); manualNavigation = false;
            textarea.focus({ preventScroll: true });
            navigationObserver?.refresh(); publish();
            return;
          }
          if (pending.enter === "conversation") {
            if (!sessionId) return;
            if (openState === "error") { take(token); return; }
            if (openState && openState !== "open") return;
            const context = navigationContext();
            if (context.scope || ["menu", "modal", "inactive", "composition"].includes(context.reason)) { cancelPending(); return; }
            const binding = ctx.sessions.binding(sessionId);
            if (!binding) return;
            if (committed !== token) { setCommitted(token); return; }
            cancelPending(); manualNavigation = false;
            ctx.conversation.input.for(binding.ctx).focus();
            navigationObserver?.refresh(); publish();
            return;
          }
          if (sessionId && openState !== "open" && openState !== "error") return;
          if (model && !state?.writable && !["closed", "failed"].includes(state?.phase) && state?.info?.state !== "exited") return;
          // Wait for public readiness and one additional plugin-owned React commit.
          // There is no host focus-ready contract; never chase subsequent focus.
          if (committed !== token) { setCommitted(token); return; }
          take(token);
        }, [token, sessionId, currentTab?.id, openState, state?.writable, state?.phase, state?.info?.state, committed, revision]);
        if (!runtimeActive) return null;
        const available = returnUsable(returnRow());
        const items = COMMANDS.filter(c => {
          const key = config.bindings[c.id];
          return prefix ? key.startsWith(prefix + " ") : key && !key.includes(" ");
        });
        const gTabCount = prefix === "g" && !navigationScope && !activePanel() ? Math.min(9, tabs().length) : 0;
        const keepFocus = event => { if (event.pointerType !== "touch") event.preventDefault(); };
        // A preview that appears under a resting cursor must still expire. Only
        // real movement inside it (or keyboard focus) pauses its reading time.
        const hoverMove = event => {
          const point = `${event.clientX},${event.clientY}`;
          if (hoverPoint !== undefined && hoverPoint !== point) pauseHint();
          hoverPoint = point;
        };
        // The host marks body portals no-drag, which is inherited even by a
        // pointer-transparent cue. Reset only our wrapper; interactive panels
        // explicitly opt out of dragging in our CSS.
        const overlay = h("div", { className: "sc-root", style: { WebkitAppRegion: "initial" }, ref: el => { layer = el; } },
          navigationScope && h("div", { className: "sc-anchor", tabIndex: -1, "aria-hidden": true, ref: el => { scopeAnchor = el; } }),
          h(FocusCue),
          navigating && prefix === "g" && !navigationScope && !activePanel() && h(TabBadges),
          navigating && (hints || (prefix && prefixShown) || entryHint) && h("section", { className: "sc-panel", "aria-label": copy.guide,
            onPointerMove: hoverMove, onFocusCapture: pauseHint,
            onPointerLeave: event => { hoverPoint = undefined; if (!event.currentTarget.contains(document.activeElement)) resumeHint(); },
            onBlurCapture: event => { if (!event.currentTarget.contains(event.relatedTarget) && !event.currentTarget.matches(":hover")) resumeHint(); } },
            h("header", { className: "sc-panel-header" }, h("span", { className: "sc-panel-title" }, h("span", { className: "sc-dot", "aria-hidden": true }), prefix === "g" ? copy.groups.go : prefix === "n" ? copy.new : copy.short), h("span", { className: "sc-muted" }, surfaceLabel()),
              h("button", { type: "button", className: "sc-icon-button", "aria-label": copy.settings, title: copy.settings, onPointerDown: keepFocus, onClick: () => run("pluginSettings") }, "⚙")),
            h("div", { className: "sc-grid" },
              items.map(c => h("button", { type: "button", className: "sc-key-row", key: c.id, "data-sc-command": c.id, onPointerDown: keepFocus, onClick: () => run(c.id) }, h("span", { className: "sc-keys" }, keyCaps(prefix ? config.bindings[c.id].split(" ")[1] : config.bindings[c.id])), h("span", null, c.id === "closeTab" ? (navigationScope ? copy.closeSettings : activePanel() ? copy.closePage : copy.closeTool) : copy.commands[c.id]))),
              gTabCount > 0 && h("button", { type: "button", className: "sc-key-row", key: "tab-digits", "data-sc-command": "tab:0", onPointerDown: keepFocus, onClick: () => run("tab:0") }, h("span", { className: "sc-keys" }, keyCaps(gTabCount > 1 ? `1-${gTabCount}` : "1")), h("span", null, copy.jumpTool))),
            !prefix && h("div", { className: "sc-prefix-row" }, [ ["n", copy.new], ["g", copy.groups.go] ].map(([key, label]) => h("button", { type: "button", key, onPointerDown: keepFocus, onClick: () => { clearHint(); enterPrefix(key, true); hints = false; focusScopeAnchor(navigationScope).focus({ preventScroll: true }); publish(); } }, h("span", { className: "sc-keys" }, keyCaps(key)), label, h("span", { className: "sc-chevron", "aria-hidden": true }, "›")))),
            h("footer", { className: "sc-panel-footer" }, h("span", null, prefix === "n" ? copy.newHint : prefix ? copy.prefixHint : navigationScope ? copy.settingsHint : area === "sidebar" ? copy.sideHint : area === "conversation" ? (activePanel() ? copy.pageHint : copy.chatHint) : formatMessage(copy.returnHint, { shortcut: returnLabel() })), h("span", null, "esc ", prefix ? copy.goBack : copy.hide))),
          notice && h("div", {
            key: noticeCompact ? `toast-${noticeSeq}` : "notice",
            role: "status",
            className: "sc-notice",
            "data-sc-compact": noticeCompact ? "" : undefined,
            "data-sc-tone": noticeCompact && noticeTone ? noticeTone : undefined,
            "data-sc-leaving": noticeCompact && noticeLeaving ? "" : undefined
          }, noticeCompact && toastIcon(noticeTone), h("span", { className: "sc-notice-text" }, notice)));
        return h("div", { className: "sc-root", ref: el => { root = el; }, "data-sc-navigation": navigating ? "true" : "false", "data-sc-area": surfaceArea(), "data-sc-prefix": prefix },
          h("div", { id: "sc-navigation-anchor", ref: el => { anchor = el; }, className: "sc-anchor", tabIndex: -1, role: "group", "aria-label": formatMessage(copy.anchorHint, { enter: config.bindings.enter || copy.click }) }),
          // shell.overlay is below fullscreen tools (20 vs 40). Keep our anchor
          // in that slot for layout ownership, but paint our pointer-transparent
          // cues and on-demand help outside its stacking context. Settings still
          // need their own modal top layer.
          createPortal(overlay, navigationScope || document.body),
          searchRequest && h(SessionSearch, { key: searchRequest.id, request: searchRequest }),
          !navigating && !available && h("button", { type: "button", className: "sc-peek", onClick: () => take(undefined, true, null, true) }, copy.returnMode));
      }

      // Redraw the mounted components in place so language changes preserve
      // the query, focus and unsaved key bindings.
      ctx.effect(() => {
        const changed = () => {
          const next = currentCopy();
          if (copy === next) return;
          copy = next;
          clearNotice();
          if (storageError) {
            const loaded = readConfig(raw, copy);
            storageError = loaded.error || loaded.notice || "";
          }
          publish(true);
        };
        return locale?.subscribe?.(changed) ?? ctx.on?.("locale/change", changed);
      }, "shortcutter.locale");

      // Older hosts keep the metadata switcher when the status service is absent.
      ctx.inject(["uiSession", "uiSession.sessionStatus"], scope => {
        scope.effect(() => {
          sessionStatus = scope.uiSession.sessionStatus;
          publish(true);
          return () => { sessionStatus = undefined; publish(true); };
        }, "shortcutter.session-status");
      });
      ctx.effect(() => {
        const style = document.createElement("style"); style.dataset.shortcutter = ""; style.textContent = STYLE; document.head.append(style);
        return () => style.remove();
      }, "shortcutter.style");
      ctx.effect(() => ctx.slots.inject("plugins.bundle.config", () => ctx.slots.register({
        name: "plugins.bundle.config", key: "dsh-shortcutter"
      }, Preferences)), "shortcutter.settings");

      const registerShortcut = command => {
        try { return ctx.shortcuts.register(command); }
        catch {
          // Another plugin may have claimed the default. Keep a visible entry and
          // let the user choose a free combination in the official registry.
          try { return ctx.shortcuts.register({ ...command, defaults: {} }); }
          catch { return () => {}; }
        }
      };

      const stopRuntime = () => {
        if (!stopRuntimeEffects) return;
        const cleanup = stopRuntimeEffects;
        stopRuntimeEffects = null;
        runtimeActive = false;
        const activeEl = document.activeElement;
        const hadOwnFocus = own(activeEl);
        const restoreTarget = hadOwnFocus && visible(returnElement) ? returnElement : null;
        returnElement = undefined;
        stopRecording();
        clearTimeout(pendingTimer); pendingTimer = undefined; pending = undefined;
        clearTimeout(resetTimer); resetTimer = undefined;
        clearTimeout(submitTimer); submitTimer = undefined;
        clearNotice(); clearHint(); clearPrefixTimers();
        prefix = ""; prefixShown = false; hints = false;
        navigating = false; navigationScope = null; manualNavigation = false;
        handledEscape = false; altGraph = false;
        firstNavigation = true; seenSession = false;
        if (searchRequest) {
          searchRequest = undefined;
          searchDialog?.close?.();
          searchDialog = undefined;
        }
        cleanup();
        if (restoreTarget && visible(restoreTarget) && restoreTarget !== document.body) {
          restoreTarget.focus({ preventScroll: true });
        }
        if (hadOwnFocus && document.activeElement === activeEl && activeEl instanceof HTMLElement && activeEl !== document.body) {
          activeEl.blur();
        }
        anchor = scopeAnchor = root = layer = undefined;
      };

      const startRuntime = () => {
        if (!alive || splitsActive || stopRuntimeEffects) return;
        runtimeActive = true;
        // Re-sync local config in case another window modified it while paused.
        try {
          const latest = localStorage.getItem(STORAGE_KEY);
          if (latest !== raw) {
            raw = latest;
            const loaded = readConfig(raw, copy);
            if (loaded.config) { config = loaded.config; storageError = loaded.notice || ""; }
            else storageError = loaded.error;
          }
        } catch {}
        const disposers = [];
        const add = fn => { if (typeof fn === "function") disposers.push(fn); };

        // shortcutter.overlay
        add(ctx.slots.inject("shell.overlay", () => ctx.slots.register({ name: "shell.overlay", id: "shortcutter", order: 999 }, Panel)));

        // shortcutter.return
        add(registerShortcut({
          id: RETURN_ID, label: () => copy.nativeReturn, aliases: [],
          defaults: { "desktop:macos": DEFAULT_RETURN_BINDING },
          regions: ["page", "editable", "terminal"], modals: ["settings"],
          resolve: input => {
            if (!alive || !runtimeActive) return { status: "blocked", reason: "modal" };
            const nativeWebviewTarget = input?.source === "webview" ? input.target : null;
            return ["menu", "modal", "inactive", "composition"].includes(navigationContext({ nativeWebviewTarget }).reason)
              ? { status: "blocked", reason: "modal" }
              : { status: "handled", run: () => take(undefined, true, nativeWebviewTarget, true) };
          }
        }));

        // shortcutter.copy-url
        add(registerShortcut({
          id: COPY_URL_ID, label: () => copy.nativeCopy,
          aliases: ["copy url", "copy browser url", "copy file path", "复制网址", "复制浏览器网址", "复制文件路径"],
          defaults: { "desktop:macos": DEFAULT_COPY_URL_BINDING },
          regions: ["page", "editable", "terminal"], modals: [],
          resolve: input => {
            if (!alive || !runtimeActive) return { status: "blocked", reason: "modal" };
            const nativeWebviewTarget = input?.source === "webview" ? input.target : null;
            const context = navigationContext({ nativeWebviewTarget });
            return context.scope || ["menu", "modal", "inactive", "composition"].includes(context.reason)
              ? { status: "blocked", reason: "modal" }
              : { status: "handled", run: () => { void copyCurrentAddress(input); } };
          }
        }));

        // shortcutter.local-keys
        add(ctx.shortcuts.observeFixedInput(input => {
          if (!alive || !runtimeActive) return;
          if (input.type === "reset") {
            // The host also resets on pointerdown/focusin. Let our own controls
            // finish those events, so the menu stays mounted until their click.
            const reset = ++inputReset;
            clearTimeout(resetTimer);
            resetTimer = setTimeout(() => {
              if (alive && runtimeActive && reset === inputReset && (prefix || hints)) { prefix = ""; hints = false; publish(); }
            }, 0);
            return;
          }
          const { gesture: g, context: c } = input;
          if (handledEscape && g.code === "Escape") { handledEscape = false; return; }
          // Any real key during the pause after an explicit return means the user
          // already knows what to press: keep that sequence quiet.
          if (hintDelayTimer !== undefined && !/^(Shift|Control|Meta|Alt)/.test(g.code)) clearHint();
          if (c.target !== anchor && !own(c.target) && !g.meta && !g.control && !g.alt && !/^(Shift|Control|Meta|Alt)/.test(g.code)) {
            firstNavigation = false;
            if (pending) cancelPending();
          }
          // macOS Chinese IMEs report keyCode 229 (or leave host composition guards
          // set) on non-input surfaces while preserving physical event.code. Yield
          // to IME composition only inside actual editable/embedded targets.
          if (g.defaultPrevented || g.repeat || g.control || g.meta || g.alt || altGraph) return;
          const inEditableOrContent = isNavigationInput(c.target) || isNavigationContent(c.target);
          if (inEditableOrContent && g.composing) return;
          if (g.code === "Escape") {
            if (!g.shift) handleEscape(c.target, { prevent: () => input.consume(), stop: () => {} });
            return;
          }
          if (!navigating && inEditableOrContent) return;
          const context = navigationObserver?.refresh() || navigationContext();
          if (context.reason === "modal" && context.sidebarDrawer?.contains(c.target)
            && c.target === context.active && (config.autoNavigate || manualNavigation)
            && !inEditableOrContent && !nativeNavigationKey(c.target, g.code)) {
            // A drawer owns its keys. Only the user's sidebar toggle can close it here.
            const key = tokenFromGesture(g), binding = config.bindings.sidebar;
            if (key && binding === (prefix ? `${prefix} ${key}` : key)) {
              input.consume(); clearPrefixTimers(); run("sidebar");
            } else if (key && binding.startsWith(key + " ")) {
              input.consume(); enterPrefix(key, false);
            } else if (prefix) { prefix = ""; clearPrefixTimers(); }
            return;
          }
          if (["menu", "modal", "inactive", "composition"].includes(context.reason)) return;
          if (!context.navigating || c.target !== document.activeElement || nativeNavigationKey(c.target, g.code)) return;
          const result = resolveSequence(config.bindings, prefix, tokenFromGesture(g));
          if (!result.consume) return;
          // g opens its menu at once only when help was already on screen.
          const helpVisible = hints || entryHint || (!!prefix && prefixShown);
          inputReset++; input.consume(); clearHint();
          if (result.prefix) enterPrefix(result.prefix, helpVisible);
          else { prefix = ""; clearPrefixTimers(); }
          hints = result.toggleHints ? !hints : false;
          if (result.command) run(result.command);
          else if (result.tabIndex !== undefined) run(`tab:${result.tabIndex}`);
          publish();
        }));

        // shortcutter.session
        {
          let mountedSession;
          const changed = () => {
            if (!alive || !runtimeActive) return;
            const id = mounted();
            if (!id && activePanel()) {
              mountedSession = undefined;
              if (!seenSession) { seenSession = true; area = "conversation"; target = undefined; requestNavigation(); }
              return;
            }
            if (seenSession && id === mountedSession) return;
            seenSession = true; mountedSession = id;
            if (id) sessionHistory = [id, ...sessionHistory.filter(item => item !== id)].slice(0, 100);
            if (pending?.selectSession && !id) return;
            if (pending?.selectSession === id && id) {
              pending = { ...pending, session: id, awaitSessionChange: false };
              area = "conversation"; target = undefined; publish();
            } else if (pending?.enter === "conversation" && id) {
              pending = { ...pending, session: id, awaitSessionChange: false };
              area = "conversation"; target = undefined;
              publish();
            } else if (!pending?.toolTarget || pending.session !== id) {
              area = "conversation"; target = undefined;
              requestNavigation();
            }
          };
          add(ctx.sidebarRight.mounted.subscribe(changed));
          changed();
        }

        // shortcutter.panel
        if (ctx.layout.panelInfo?.subscribe) {
          let lastPanel = activePanel();
          add(ctx.layout.panelInfo.subscribe(() => {
            if (!alive || !runtimeActive) return;
            const panel = activePanel();
            if (panel === lastPanel) return;
            lastPanel = panel;
            area = "conversation"; target = undefined;
            if (!pending?.enter && !pending?.selectSession) requestNavigation();
            publish();
          }));
        }

        // shortcutter.tool-history
        {
          let timer, disposed = false, inventory;
          const read = () => {
            if (disposed || !alive || !runtimeActive) return;
            const nextInventory = ctx.sidebarRight.openTabs.getSnapshot();
            if (inventory !== nextInventory) {
              inventory = nextInventory; toolHistory.reconcile(inventory);
            }
            rememberActiveTool();
            if (!pending && !navigationContext().scope) rememberArea(document.activeElement);
            // Also lets a pending tool handoff observe its committed host pane.
            publish(!!pending);
          };
          const schedule = () => { clearTimeout(timer); timer = setTimeout(read, 0); };
          const markers = '[data-dockkit-tab], [data-dockkit-pane], [data-dockkit-float], [data-sidebar-right-tab]';
          const observer = new MutationObserver(records => {
            if (records.some(record => !own(record.target) && (record.type === "attributes"
              || pending?.toolTarget || [...record.addedNodes, ...record.removedNodes].some(node => node instanceof Element
                && (node.matches(markers) || node.querySelector(markers)))))) schedule();
          });
          observer.observe(document.body, { subtree: true, childList: true, attributes: true,
            attributeFilter: ["aria-selected", "data-dockkit-pane-active", "data-dockkit-float-active", "data-sidebar-right-open", "data-sidebar-right-tab"] });
          const focused = event => {
            const captured = ctx.sidebarRight.focusedTarget(event.target);
            if (captured) toolHistory.remember(captured.sessionId, captured.tabId, tabs());
            if (pending?.toolTarget && !own(event.target) && event.target !== pending.origin
              && event.target !== document.body && captured?.tabId !== pending.toolTarget.tabId) cancelPending();
            schedule();
          };
          const off = ctx.sidebarRight.openTabs.subscribe(schedule);
          const clicked = event => {
            if (pending || event.target.closest?.('[data-sidebar-right-session]')) schedule();
          };
          document.addEventListener("focusin", focused, true);
          document.addEventListener("click", clicked, true);
          read();
          add(() => {
            disposed = true; clearTimeout(timer); observer.disconnect(); off();
            document.removeEventListener("focusin", focused, true); document.removeEventListener("click", clicked, true);
          });
        }

        // shortcutter.lifecycle
        {
          navigationObserver = observeNavigationContext(document, {
            read: navigationContext,
            ignore: own,
            changed: next => {
              if (!alive || !runtimeActive) return;
              if (own(next.active)) inputReset++;
              if (["input", "content"].includes(next.reason)) manualNavigation = false;
              if (!next.scope && !pending) rememberArea(next.active);
              if (!next.navigating || navigationScope !== next.scope) {
                prefix = ""; hints = false;
                // An explicit WebView return may briefly leave the outer document
                // inactive while its anchor already owns DOM focus. A real blur,
                // hidden document, input or overlay still cancels the entry hint.
                if (next.reason !== "inactive" || document.hidden || navigationScope !== next.scope) clearHint();
              }
              navigationScope = next.scope;
              navigating = next.navigating;
              publish();
            }
          });
          const pointer = event => {
            if (own(event.target)) { inputReset++; return; }
            firstNavigation = false;
            // Mouse use elsewhere is not a request for keyboard help: cancel a
            // scheduled preview and put away a visible one.
            cancelPending(); prefix = ""; hints = false; clearHint();
            const context = navigationContext();
            if (!context.scope && !["menu", "modal"].includes(context.reason)) {
              rememberArea(event.target);
              if (columns().right?.contains(event.target) && !ctx.sidebarRight.focusedTarget(event.target)) {
                area = ctx.sidebarRight.active()?.kind || "right";
                target = ctx.sidebarRight.commandTarget(null);
              }
            }
            publish();
          };
          // Runs on body bubble: after React/Lexical local popups (#root), before
          // SettingsRoot's document Escape close and DSH's window stop-shortcut.
          const bodyEscape = event => {
            if ((event.key !== "Escape" && event.code !== "Escape") || event.defaultPrevented
              || event.repeat || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || altGraph) return;
            const targetEl = event.composedPath?.().find(node => node instanceof Element) || event.target;
            if ((isNavigationInput(targetEl) || isNavigationContent(targetEl)) && (event.isComposing || event.keyCode === 229)) return;
            if (hintDelayTimer !== undefined) clearHint();
            if (targetEl !== anchor && !own(targetEl)) {
              firstNavigation = false;
              if (pending) cancelPending();
            }
            if (handleEscape(targetEl, { prevent: () => event.preventDefault(), stop: () => event.stopPropagation() })) {
              handledEscape = true;
              queueMicrotask(() => { handledEscape = false; });
            }
          };
          const modalEscape = event => {
            if ((event.key !== "Escape" && event.code !== "Escape") || (event.target !== document && event.target !== document.documentElement)) return;
            const context = navigationObserver.refresh();
            if (!context.scope || !context.navigating || (!prefix && !hints && !entryHint)
              || event.defaultPrevented || event.repeat || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || altGraph) return;
            event.preventDefault(); event.stopPropagation();
            inputReset++; prefix = ""; hints = false; clearHint(); clearPrefixTimers(); publish();
          };
          const trackModifier = event => { altGraph = !!event.getModifierState?.("AltGraph"); };
          const guardCompositionReset = event => {
            if (own(event.target) || (event.type === "compositionend" && navigating)) {
              queueMicrotask(() => { if (alive && runtimeActive) inputReset++; });
            }
          };
          // The initial activation retains the existing one-shot handoff. Later
          // activation only observes the focused control; it never moves focus.
          const activate = () => { if (firstNavigation) requestNavigation(); else navigationObserver.refresh(); };
          const blur = () => {
            altGraph = false;
            cancelPending(); prefix = ""; hints = false; clearHint(); navigating = false; publish();
          };
          const storage = event => {
            if (event.key !== STORAGE_KEY || event.storageArea !== localStorage) return;
            raw = event.newValue;
            const loaded = readConfig(raw, copy);
            if (loaded.config) { config = loaded.config; storageError = loaded.notice || ""; }
            else storageError = loaded.error;
            prefix = ""; hints = false; clearHint(); cancelPending(); navigationObserver.refresh(); publish();
          };
          const submitted = event => {
            const form = event.target;
            if (!(form instanceof HTMLFormElement) || !config.autoNavigate) return;
            const pane = form.closest("[data-dockkit-pane]");
            const captured = pane && ctx.sidebarRight.focusedTarget(form);
            if (!pane || !captured || tabs().find(t => t.tabId === captured.tabId)?.kind !== "browser") return;
            if (!form.contains(document.activeElement)) return;
            clearTimeout(submitTimer);
            submitTimer = setTimeout(() => {
              submitTimer = undefined;
              if (!alive || !runtimeActive || !config.autoNavigate || !pane.isConnected) return;
              if (pane.querySelector('[role="alert"]') || !form.contains(document.activeElement)) return;
              if (ctx.sidebarRight.active()?.id !== captured.tabId) return;
              take(undefined, true);
            }, 0);
          };
          document.addEventListener("keydown", trackModifier, true);
          document.addEventListener("keyup", trackModifier, true);
          document.addEventListener("compositionstart", guardCompositionReset, true);
          document.addEventListener("compositionend", guardCompositionReset, true);
          document.addEventListener("submit", submitted);
          document.body.addEventListener("keydown", bodyEscape);
          document.addEventListener("keydown", modalEscape, true);
          document.addEventListener("pointerdown", pointer, true);
          const stopHeaderNavigation = observeToolHeaderNavigation(document, {
            enabled: () => config.autoNavigate,
            blocked: () => {
              const context = navigationObserver.refresh();
              return !!context.scope || ["menu", "modal", "inactive", "composition"].includes(context.reason);
            },
            headerFor: element => {
              const captured = ctx.sidebarRight.focusedTarget(element);
              return captured && navigationToolHeader(element, { sessionId: mounted(), kind: tabs().find(tab => tab.tabId === captured.tabId)?.kind });
            },
            capture: element => ctx.sidebarRight.focusedTarget(element),
            current: captured => !!captured.tabId && ctx.sidebarRight.active()?.id === captured.tabId && ctx.sidebarRight.isTargetCurrent(captured),
            navigate: captured => {
              target = captured;
              area = tabs().find(tab => tab.tabId === captured.tabId)?.kind || "right";
              toolHistory.remember(captured.sessionId, captured.tabId, tabs());
              requestNavigation(captured);
            }
          });
          window.addEventListener("focus", activate);
          window.addEventListener("blur", blur);
          window.addEventListener("storage", storage);
          add(() => {
            stopHeaderNavigation();
            navigationObserver?.dispose();
            navigationObserver = undefined;
            document.removeEventListener("keydown", trackModifier, true);
            document.removeEventListener("keyup", trackModifier, true);
            document.removeEventListener("compositionstart", guardCompositionReset, true);
            document.removeEventListener("compositionend", guardCompositionReset, true);
            document.removeEventListener("submit", submitted);
            document.body.removeEventListener("keydown", bodyEscape);
            document.removeEventListener("keydown", modalEscape, true);
            document.removeEventListener("pointerdown", pointer, true);
            window.removeEventListener("focus", activate);
            window.removeEventListener("blur", blur);
            window.removeEventListener("storage", storage);
          });
        }

        stopRuntimeEffects = () => {
          for (let i = disposers.length - 1; i >= 0; i--) disposers[i]();
        };
      };

      const isSplitsSlotEntry = entry => entry?.options?.id === "dsh-splits" || entry?.id === "dsh-splits";
      const hasSplitsSlot = () => Boolean(ctx.slots.entriesOfSlot("shell.overlay")?.some(isSplitsSlotEntry));
      const hasSplitsDom = () => Boolean(document.querySelector("[data-dsh-splits]"));
      const detectSplits = () => hasSplitsSlot() || hasSplitsDom();

      ctx.effect(() => {
        const setSplitsActive = next => {
          const active = Boolean(next);
          if (!alive || active === splitsActive) return;
          splitsActive = active;
          if (splitsActive) stopRuntime();
          else startRuntime();
          publish(true);
        };

        const onSplitsState = event => {
          if (!alive) return;
          const active = event?.detail?.active;
          if (typeof active === "boolean") setSplitsActive(active);
          else setSplitsActive(detectSplits());
        };
        window.addEventListener("dsh-splits:state", onSplitsState);

        let lastSplitsSlot = hasSplitsSlot();
        const offOverlaySlot = typeof ctx.slots.subscribe === "function"
          ? ctx.slots.subscribe("shell.overlay", () => {
              if (!alive) return;
              const nextSlot = hasSplitsSlot();
              if (nextSlot === lastSplitsSlot) return;
              lastSplitsSlot = nextSlot;
              if (nextSlot) setSplitsActive(true);
              else if (!hasSplitsDom()) setSplitsActive(false);
            })
          : null;

        const hasSplitsNode = node => node instanceof Element && !own(node)
          && (node.hasAttribute("data-dsh-splits") || !!node.querySelector("[data-dsh-splits]"));
        let observedOverlay = null;
        const attachSplitsObserver = () => {
          splitsObserver.disconnect();
          observedOverlay = document.querySelector("[data-shell-overlay]");
          if (observedOverlay) {
            splitsObserver.observe(observedOverlay, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-dsh-splits"] });
            if (document.body) splitsObserver.observe(document.body, { childList: true });
          } else if (document.body) {
            splitsObserver.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-dsh-splits"] });
          }
        };
        const splitsObserver = new MutationObserver(records => {
          if (!alive) return;
          let sawAdd = false, sawRemove = false, sawAttr = false;
          for (const record of records) {
            if (record.type === "attributes" && record.attributeName === "data-dsh-splits") {
              if (!own(record.target)) sawAttr = true;
            } else if (record.type === "childList") {
              for (const node of record.addedNodes) if (hasSplitsNode(node)) sawAdd = true;
              for (const node of record.removedNodes) if (hasSplitsNode(node)) sawRemove = true;
            }
          }
          if ((!observedOverlay || !observedOverlay.isConnected) && document.querySelector("[data-shell-overlay]")) {
            attachSplitsObserver();
            if (hasSplitsDom()) sawAdd = true;
          } else if (observedOverlay && !observedOverlay.isConnected) {
            attachSplitsObserver();
            sawRemove = true;
          }
          if (!sawAdd && !sawRemove && !sawAttr) return;
          if (sawAdd || sawAttr) {
            if (hasSplitsDom()) setSplitsActive(true);
            else if (!hasSplitsSlot()) setSplitsActive(false);
          } else if (sawRemove) {
            setSplitsActive(detectSplits());
          }
        });
        attachSplitsObserver();

        splitsActive = detectSplits();
        if (!splitsActive) startRuntime();

        return () => {
          alive = false;
          window.removeEventListener("dsh-splits:state", onSplitsState);
          offOverlaySlot?.();
          splitsObserver.disconnect();
          stopRecording();
          stopRuntime();
          listeners.clear();
        };
      }, "shortcutter.splits-guard");
    }
    return { inject, apply };
  }
});
