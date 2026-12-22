import React, { useState, useEffect, useRef, useCallback } from "react";
import {
  X,
  ExternalLink,
  AlertCircle,
  Terminal,
  Globe,
  RefreshCw,
  ArrowLeft,
  ArrowRight,
  Home,
  Plus,
  Search,
  Play,
  Maximize2,
  Minimize2,
  Sparkles,
  Shield,
  BookOpen,
  Film,
  Compass,
  Music,
  Code2,
  Layers,
  ChevronRight,
  Tv,
  Newspaper,
  ListVideo,
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";

export type BrowserMode = "web" | "youtube" | "search" | "start";

export interface Tab {
  id: string;
  url: string;
  displayUrl: string;
  title: string;
  favicon?: string;
  mode: BrowserMode;
  searchQuery?: string;
  history: string[];
  currentIndex: number;
  isLoading: boolean;
  openedExternally?: boolean;
}

interface SearchResultPayload {
  query: string;
  instantAnswer: { heading: string; text: string; url: string; source: string; image?: string } | null;
  webResults: Array<{ title: string; url: string; snippet: string; source: string; type: "web" | "news" | "wiki" }>;
  newsResults: Array<{ title: string; url: string; source: string; pubDate: string }>;
  videos: Array<{
    videoId: string;
    title: string;
    thumbnail: string;
    author: string;
    duration?: string;
    views?: string;
  }>;
}

interface BrowserAgentProps {
  url: string;
  onClose: () => void;
  onActionComplete?: (result: any) => void;
  actionTrigger?: {
    type: string;
    args: any;
    id: string;
    callback: (res: any) => void;
  } | null;
}

export const KNOWN_YOUTUBE_VIDEOS: Record<string, string> = {
  lofi: "jfKfPfyJRdk",
  "lofi hip hop": "jfKfPfyJRdk",
  relaxing: "jfKfPfyJRdk",
  "study music": "jfKfPfyJRdk",
  synthwave: "4xDzrJKXOOY",
  believer: "7wtfhZwyrcc",
  "shape of you": "JGwWNGJdvx8",
  "blinding lights": "4NRXx6U8ABQ",
  starboy: "34Na4j8AVgA",
  piano: "mIYzp5rcTvU",
  jazz: "e3L1IasDCY8",
  rain: "mPZkdNFkNps",
};

export const extractYouTubeVideoId = (urlStr: string): string | null => {
  if (!urlStr) return null;
  const trimmed = urlStr.trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) return trimmed;
  const match1 = trimmed.match(/(?:watch\?v=|\/embed\/|\/v\/|\/shorts\/)([^"&?\/ ]{11})/i);
  if (match1?.[1]) return match1[1];
  const match2 = trimmed.match(/youtu\.be\/([^"&?\/ ]{11})/i);
  if (match2?.[1]) return match2[1];
  const match3 = trimmed.match(/[?&]v=([^"&?\/ ]{11})/i);
  if (match3?.[1]) return match3[1];
  return null;
};

export const isYouTubeIntent = (input: string): boolean => {
  if (!input) return false;
  const trimmed = input.trim().toLowerCase();
  if (trimmed.includes("youtube.com") || trimmed.includes("youtu.be")) return true;
  if (/^[a-zA-Z0-9_-]{11}$/.test(input.trim())) return true;
  if (/^(?:play|listen to|stream)\b/i.test(trimmed)) return true;
  if (/\b(?:youtube|music video|song|lofi|synthwave)\b/i.test(trimmed)) return true;
  return false;
};

const cleanYouTubeSearchTerm = (raw: string): string => {
  let text = raw.trim();
  if (text.includes("youtube.com") || text.includes("youtu.be")) {
    try {
      const parsed = new URL(text.startsWith("http") ? text : `https://${text}`);
      const q = parsed.searchParams.get("search_query") || parsed.searchParams.get("q");
      if (q) return q.trim();
    } catch {}
    if (/^https?:\/\/(www\.|m\.)?youtube\.com\/?$/i.test(text) || text.toLowerCase() === "youtube.com") {
      return "trending music";
    }
  }
  return text
    .replace(/^(?:search(?:\s+for)?|find|play|listen to|stream|open)\s+/i, "")
    .replace(/\s+(?:on|in)\s+youtube/i, "")
    .replace(/youtube\.com|youtu\.be|youtube/gi, "")
    .trim();
};

const buildYouTubeEmbedUrl = (videoId: string) =>
  `https://www.youtube.com/embed/${videoId}?autoplay=1&enablejsapi=1&rel=0&playsinline=1`;

export const getFaviconUrl = (urlStr: string): string => {
  if (!urlStr || urlStr === "about:blank" || urlStr.startsWith("search://")) return "";
  try {
    const parsed = new URL(urlStr.startsWith("http") ? urlStr : `https://${urlStr}`);
    return `https://www.google.com/s2/favicons?domain=${parsed.hostname}&sz=32`;
  } catch {
    return "";
  }
};

export const getCleanTitleFromUrl = (urlStr: string, mode: BrowserMode = "web", searchQuery?: string): string => {
  if (!urlStr || urlStr === "about:blank" || mode === "start") return "New Tab";
  if (mode === "search") return searchQuery ? `Search: ${searchQuery}` : "Web Search";
  if (mode === "youtube" || urlStr.includes("youtube.com") || urlStr.includes("youtu.be")) {
    return searchQuery ? `YouTube: ${searchQuery}` : "YouTube Player";
  }
  try {
    const parsed = new URL(urlStr.startsWith("http") ? urlStr : `https://${urlStr}`);
    if (parsed.hostname.includes("wikipedia.org")) {
      const last = parsed.pathname.split("/").filter(Boolean).pop();
      return last && last !== "Main_Page" ? decodeURIComponent(last).replace(/_/g, " ") : "Wikipedia";
    }
    return parsed.hostname.replace(/^www\./, "");
  } catch {
    return "Web Page";
  }
};

export const routeInputToUrl = (
  input: string
): { finalUrl: string; displayUrl: string; mode: BrowserMode; searchQuery?: string; needsAsyncYt?: boolean } => {
  const trimmed = input.trim();
  if (!trimmed || trimmed === "about:blank" || trimmed.toLowerCase() === "start" || trimmed.toLowerCase() === "home") {
    return { finalUrl: "about:blank", displayUrl: "", mode: "start" };
  }

  // Native internal search:// scheme (used when navigating back/forward in history)
  if (trimmed.startsWith("search://")) {
    const q = decodeURIComponent(trimmed.slice("search://".length));
    return { finalUrl: trimmed, displayUrl: q, mode: "search", searchQuery: q };
  }

  // 1. YouTube / Play Music Intent
  if (isYouTubeIntent(trimmed)) {
    const directId = extractYouTubeVideoId(trimmed);
    if (directId) {
      return {
        finalUrl: buildYouTubeEmbedUrl(directId),
        displayUrl: `https://youtube.com/watch?v=${directId}`,
        mode: "youtube",
      };
    }
    const q = cleanYouTubeSearchTerm(trimmed) || "lofi hip hop";
    const fallbackId = KNOWN_YOUTUBE_VIDEOS[q.toLowerCase()] || "jfKfPfyJRdk";
    return {
      finalUrl: buildYouTubeEmbedUrl(fallbackId),
      displayUrl: `https://youtube.com/results?search_query=${encodeURIComponent(q)}`,
      mode: "youtube",
      searchQuery: q,
      needsAsyncYt: true,
    };
  }

  // 2. Real domain or explicit http(s) URL
  const domainPattern = /^(https?:\/\/)?([a-zA-Z0-9-]+\.)+[a-zA-Z]{2,}(:\d+)?(\/.*)?$/i;
  if (domainPattern.test(trimmed)) {
    const formatted = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    // Redirect raw Bing/Google search URLs directly into our fast native Search Results view!
    try {
      const parsed = new URL(formatted);
      if (
        (parsed.hostname.includes("google.com") || parsed.hostname.includes("bing.com") || parsed.hostname.includes("duckduckgo.com")) &&
        parsed.searchParams.get("q")
      ) {
        const q = parsed.searchParams.get("q")!.trim();
        return { finalUrl: `search://${encodeURIComponent(q)}`, displayUrl: q, mode: "search", searchQuery: q };
      }
    } catch {}
    return { finalUrl: formatted, displayUrl: formatted, mode: "web" };
  }

  // 3. Any natural search query -> Native DELILAH Live Search Results
  return {
    finalUrl: `search://${encodeURIComponent(trimmed)}`,
    displayUrl: trimmed,
    mode: "search",
    searchQuery: trimmed,
  };
};

const checkIsRestricted = (urlStr: string): { restricted: boolean; reason: string } => {
  if (!urlStr || urlStr === "about:blank" || urlStr.startsWith("search://")) {
    return { restricted: false, reason: "" };
  }
  if (urlStr.includes("youtube.com/embed") || Boolean(extractYouTubeVideoId(urlStr))) {
    return { restricted: false, reason: "" };
  }
  try {
    const parsed = new URL(urlStr.startsWith("http") ? urlStr : `https://${urlStr}`);
    const host = parsed.hostname.toLowerCase();
    if (host === "google.com" || host === "www.google.com" || host === "mail.google.com" || host === "gmail.com") {
      return {
        restricted: true,
        reason: "Google blocks embedded webview frames. Use DELILAH Search above or launch in a native tab.",
      };
    }
    if (host.includes("chatgpt.com") || host.includes("openai.com")) {
      return {
        restricted: true,
        reason: "ChatGPT requires top-level Cloudflare & login cookies.",
      };
    }
    if (host.includes("facebook.com") || host.includes("instagram.com") || host === "x.com" || host === "twitter.com") {
      return {
        restricted: true,
        reason: "Social login sites block iframe proxies. Open directly in a native browser tab.",
      };
    }
  } catch {}
  return { restricted: false, reason: "" };
};

const makeInitialTab = (initialUrl: string): Tab => {
  const routed = routeInputToUrl(initialUrl || "about:blank");
  const restrictions = checkIsRestricted(routed.finalUrl);
  return {
    id: Math.random().toString(36).substring(2, 9),
    url: routed.finalUrl,
    displayUrl: routed.displayUrl,
    title: getCleanTitleFromUrl(routed.finalUrl, routed.mode, routed.searchQuery),
    favicon: getFaviconUrl(routed.displayUrl || routed.finalUrl),
    mode: routed.mode,
    searchQuery: routed.searchQuery,
    history: [routed.finalUrl],
    currentIndex: 0,
    isLoading: routed.mode === "web" && !restrictions.restricted,
    openedExternally: restrictions.restricted,
  };
};

export const BrowserAgent: React.FC<BrowserAgentProps> = ({ url: initialUrl, onClose, actionTrigger }) => {
  // Synchronously initialize first tab so voice actionTriggers on mount NEVER hit empty activeTabId!
  const [initialTab] = useState<Tab>(() => makeInitialTab(initialUrl));
  const [tabs, setTabs] = useState<Tab[]>([initialTab]);
  const [activeTabId, setActiveTabId] = useState<string>(initialTab.id);
  const [inputValue, setInputValue] = useState<string>(initialTab.displayUrl || "");
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);

  const [diagnosticReason, setDiagnosticReason] = useState<string | null>(
    initialTab.openedExternally ? checkIsRestricted(initialTab.url).reason : null
  );
  const [diagnosticStatus, setDiagnosticStatus] = useState<"secure" | "restricted" | "error" | "analyzing" | "blank">(
    initialTab.mode === "start" ? "blank" : initialTab.openedExternally ? "restricted" : "secure"
  );
  const [loadTimeMs, setLoadTimeMs] = useState<number>(0);
  const [showDebugPanel, setShowDebugPanel] = useState<boolean>(false);

  // Native Web Search state
  const [searchResults, setSearchResults] = useState<SearchResultPayload | null>(null);
  const [searchLoading, setSearchLoading] = useState<boolean>(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  // Live YouTube Sidebar results
  const [ytResults, setYtResults] = useState<SearchResultPayload["videos"]>([]);
  const [ytLoading, setYtLoading] = useState<boolean>(false);
  const [showYtSidebar, setShowYtSidebar] = useState<boolean>(false);

  const iframeRef = useRef<HTMLIFrameElement>(null);
  const loadStartRef = useRef<number>(Date.now());
  const loadTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeTabIdRef = useRef<string>(initialTab.id);
  const processedTriggerIdRef = useRef<string | null>(null);

  useEffect(() => {
    activeTabIdRef.current = activeTabId;
  }, [activeTabId]);

  const activeTab = tabs.find((t) => t.id === activeTabId) || tabs[0];

  const runLiveWebSearch = useCallback(async (query: string) => {
    const cleanQ = query.trim();
    if (!cleanQ) return;
    setSearchLoading(true);
    setSearchError(null);
    const t0 = Date.now();
    try {
      const res = await fetch(`/api/web-search?q=${encodeURIComponent(cleanQ)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `Search HTTP ${res.status}`);
      setSearchResults(data);
      setLoadTimeMs(Date.now() - t0);
    } catch (err: any) {
      setSearchError(err?.message || "Web search failed.");
    } finally {
      setSearchLoading(false);
    }
  }, []);

  const fetchYouTubePlaylistAndPlay = useCallback(async (tabId: string, query: string, autoPlayFirst: boolean) => {
    const cleanQ = query.trim();
    if (!cleanQ) return;
    setYtLoading(true);
    try {
      const res = await fetch(`/api/youtube-search?q=${encodeURIComponent(cleanQ)}`);
      if (!res.ok) return;
      const data = await res.json();
      const list = Array.isArray(data.results) ? data.results : [];
      setYtResults(list);
      if (list.length > 0) {
        setShowYtSidebar(true);
        if (autoPlayFirst) {
          const top = list[0];
          const embedUrl = buildYouTubeEmbedUrl(top.videoId);
          const watchUrl = `https://youtube.com/watch?v=${top.videoId}`;
          setTabs((prev) =>
            prev.map((t) =>
              t.id === tabId
                ? {
                    ...t,
                    url: embedUrl,
                    displayUrl: watchUrl,
                    title: top.title || `YouTube: ${cleanQ}`,
                    mode: "youtube",
                    isLoading: false,
                  }
                : t
            )
          );
          if (activeTabIdRef.current === tabId) {
            setInputValue(watchUrl);
          }
        }
      }
    } catch (err) {
      console.warn("[BrowserAgent] YouTube search failed:", err);
    } finally {
      setYtLoading(false);
    }
  }, []);

  // Trigger initial search or async YouTube lookup if mounted with a query/YouTube URL
  useEffect(() => {
    if (initialTab.mode === "search" && initialTab.searchQuery) {
      runLiveWebSearch(initialTab.searchQuery);
    } else if (initialTab.mode === "youtube" && initialTab.searchQuery) {
      fetchYouTubePlaylistAndPlay(initialTab.id, initialTab.searchQuery, true);
    }
  }, [initialTab, runLiveWebSearch, fetchYouTubePlaylistAndPlay]);

  // Sync address bar & active search/YouTube panel when switching tabs
  useEffect(() => {
    if (!activeTab) return;
    setInputValue(activeTab.displayUrl || (activeTab.url === "about:blank" ? "" : activeTab.url));
    if (activeTab.mode === "search" && activeTab.searchQuery && searchResults?.query !== activeTab.searchQuery) {
      runLiveWebSearch(activeTab.searchQuery);
    }
  }, [activeTabId, activeTab?.url, activeTab?.displayUrl, activeTab?.mode, activeTab?.searchQuery, searchResults?.query, runLiveWebSearch]);

  const navigateToUrl = useCallback(
    (targetInput: string, customDisplayUrl?: string, forceMode?: BrowserMode, explicitTabId?: string) => {
      const targetTabId = explicitTabId || activeTabIdRef.current;
      const rawInput = (targetInput || "").trim();

      if (loadTimeoutRef.current) {
        clearTimeout(loadTimeoutRef.current);
        loadTimeoutRef.current = null;
      }

      if (!rawInput || rawInput === "about:blank" || rawInput.toLowerCase() === "home") {
        setTabs((prev) =>
          prev.map((t) =>
            t.id === targetTabId
              ? {
                  ...t,
                  url: "about:blank",
                  displayUrl: "",
                  title: "New Tab",
                  favicon: "",
                  mode: "start",
                  searchQuery: undefined,
                  history: [...t.history.slice(0, t.currentIndex + 1), "about:blank"],
                  currentIndex: t.currentIndex + 1,
                  isLoading: false,
                  openedExternally: false,
                }
              : t
          )
        );
        setInputValue("");
        setDiagnosticStatus("blank");
        setDiagnosticReason(null);
        setShowYtSidebar(false);
        return;
      }

      let finalUrl: string;
      let displayUrl: string;
      let mode: BrowserMode;
      let searchQuery: string | undefined;
      let needsAsyncYt = false;

      if (forceMode && customDisplayUrl !== undefined) {
        finalUrl = rawInput;
        displayUrl = customDisplayUrl;
        mode = forceMode;
        if (mode === "search") searchQuery = customDisplayUrl;
      } else {
        const routed = routeInputToUrl(rawInput);
        finalUrl = routed.finalUrl;
        displayUrl = routed.displayUrl;
        mode = routed.mode;
        searchQuery = routed.searchQuery;
        needsAsyncYt = Boolean(routed.needsAsyncYt);
      }

      loadStartRef.current = Date.now();
      setDiagnosticReason(null);
      const restrictions = checkIsRestricted(finalUrl);
      setInputValue(displayUrl);

      if (mode === "search" && searchQuery) {
        setDiagnosticStatus("secure");
        setShowYtSidebar(false);
        runLiveWebSearch(searchQuery);
      } else if (restrictions.restricted) {
        setDiagnosticStatus("restricted");
        setDiagnosticReason(restrictions.reason);
      } else {
        setDiagnosticStatus("analyzing");
      }

      setTabs((prev) =>
        prev.map((t) => {
          if (t.id !== targetTabId) return t;
          const nextHistory = t.history.slice(0, t.currentIndex + 1);
          nextHistory.push(finalUrl);
          return {
            ...t,
            url: finalUrl,
            displayUrl,
            title: getCleanTitleFromUrl(finalUrl, mode, searchQuery),
            favicon: getFaviconUrl(displayUrl || finalUrl),
            mode,
            searchQuery,
            history: nextHistory,
            currentIndex: nextHistory.length - 1,
            isLoading: mode === "web" && !restrictions.restricted,
            openedExternally: restrictions.restricted,
          };
        })
      );

      if (mode === "youtube" && needsAsyncYt && searchQuery) {
        fetchYouTubePlaylistAndPlay(targetTabId, searchQuery, true);
      }

      // Safety timeout so loading spinner NEVER gets permanently stuck if a remote iframe lags
      if (mode === "web" && !restrictions.restricted) {
        loadTimeoutRef.current = setTimeout(() => {
          setTabs((prev) => prev.map((t) => (t.id === targetTabId ? { ...t, isLoading: false } : t)));
        }, 7000);
      }
    },
    [runLiveWebSearch, fetchYouTubePlaylistAndPlay]
  );

  // Intercept link & form clicks inside proxied webpages cleanly
  useEffect(() => {
    const handleNavigationMessage = (event: MessageEvent) => {
      if (event.data && event.data.type === "NAVIGATE" && typeof event.data.url === "string") {
        navigateToUrl(event.data.url);
      }
    };
    window.addEventListener("message", handleNavigationMessage);
    return () => window.removeEventListener("message", handleNavigationMessage);
  }, [navigateToUrl]);

  const handleBack = useCallback(() => {
    setTabs((prev) => {
      const current = prev.find((t) => t.id === activeTabIdRef.current);
      if (!current || current.currentIndex <= 0) return prev;
      const targetIdx = current.currentIndex - 1;
      const targetUrl = current.history[targetIdx];
      const routed = routeInputToUrl(targetUrl);
      const restrictions = checkIsRestricted(routed.finalUrl);
      setDiagnosticStatus(
        routed.mode === "start" ? "blank" : restrictions.restricted ? "restricted" : "secure"
      );
      setDiagnosticReason(restrictions.restricted ? restrictions.reason : null);
      if (routed.mode === "search" && routed.searchQuery) runLiveWebSearch(routed.searchQuery);
      return prev.map((t) =>
        t.id === current.id
          ? {
              ...t,
              url: targetUrl,
              displayUrl: routed.displayUrl,
              title: getCleanTitleFromUrl(targetUrl, routed.mode, routed.searchQuery),
              favicon: getFaviconUrl(routed.displayUrl || targetUrl),
              mode: routed.mode,
              searchQuery: routed.searchQuery,
              currentIndex: targetIdx,
              isLoading: routed.mode === "web" && !restrictions.restricted,
              openedExternally: restrictions.restricted,
            }
          : t
      );
    });
  }, [runLiveWebSearch]);

  const handleForward = useCallback(() => {
    setTabs((prev) => {
      const current = prev.find((t) => t.id === activeTabIdRef.current);
      if (!current || current.currentIndex >= current.history.length - 1) return prev;
      const targetIdx = current.currentIndex + 1;
      const targetUrl = current.history[targetIdx];
      const routed = routeInputToUrl(targetUrl);
      const restrictions = checkIsRestricted(routed.finalUrl);
      setDiagnosticStatus(
        routed.mode === "start" ? "blank" : restrictions.restricted ? "restricted" : "secure"
      );
      setDiagnosticReason(restrictions.restricted ? restrictions.reason : null);
      if (routed.mode === "search" && routed.searchQuery) runLiveWebSearch(routed.searchQuery);
      return prev.map((t) =>
        t.id === current.id
          ? {
              ...t,
              url: targetUrl,
              displayUrl: routed.displayUrl,
              title: getCleanTitleFromUrl(targetUrl, routed.mode, routed.searchQuery),
              favicon: getFaviconUrl(routed.displayUrl || targetUrl),
              mode: routed.mode,
              searchQuery: routed.searchQuery,
              currentIndex: targetIdx,
              isLoading: routed.mode === "web" && !restrictions.restricted,
              openedExternally: restrictions.restricted,
            }
          : t
      );
    });
  }, [runLiveWebSearch]);

  const handleNewTab = useCallback((initialInput: string = "about:blank") => {
    const nt = makeInitialTab(initialInput);
    setTabs((prev) => [...prev, nt]);
    setActiveTabId(nt.id);
    if (nt.mode === "search" && nt.searchQuery) runLiveWebSearch(nt.searchQuery);
    if (nt.mode === "youtube" && nt.searchQuery) fetchYouTubePlaylistAndPlay(nt.id, nt.searchQuery, true);
  }, [runLiveWebSearch, fetchYouTubePlaylistAndPlay]);

  const handleCloseTab = useCallback(
    (idToClose: string) => {
      setTabs((prev) => {
        if (prev.length <= 1) {
          onClose();
          return prev;
        }
        const idx = prev.findIndex((t) => t.id === idToClose);
        const updated = prev.filter((t) => t.id !== idToClose);
        if (activeTabIdRef.current === idToClose) {
          setActiveTabId(updated[Math.max(0, idx - 1)].id);
        }
        return updated;
      });
    },
    [onClose]
  );

  // Voice automation trigger execution (runs cleanly even on very first modal mount!)
  useEffect(() => {
    if (!actionTrigger || processedTriggerIdRef.current === actionTrigger.id) return;
    processedTriggerIdRef.current = actionTrigger.id;

    const { type, args, callback } = actionTrigger;

    const runVoiceAutomation = async () => {
      try {
        switch (type) {
          case "browserOpen": {
            const dest = String(args.url || args.query || "about:blank");
            navigateToUrl(dest);
            callback({ result: `Opened ${dest} in the browser.` });
            break;
          }
          case "browserSearch": {
            const query = String(args.query || "").trim();
            if (!query) throw new Error("Search query is required.");
            if (isYouTubeIntent(query)) {
              const cleanQ = cleanYouTubeSearchTerm(query) || query;
              const res = await fetch(`/api/youtube-search?q=${encodeURIComponent(cleanQ)}`);
              const data = res.ok ? await res.json() : { results: [] };
              const list = Array.isArray(data.results) ? data.results : [];
              setYtResults(list);
              if (list.length > 0) {
                const top = list[0];
                setShowYtSidebar(true);
                navigateToUrl(buildYouTubeEmbedUrl(top.videoId), `https://youtube.com/watch?v=${top.videoId}`, "youtube");
                callback({ result: `Playing "${top.title}" on YouTube.` });
              } else {
                const fallbackId = KNOWN_YOUTUBE_VIDEOS[cleanQ.toLowerCase()] || "jfKfPfyJRdk";
                navigateToUrl(buildYouTubeEmbedUrl(fallbackId), `https://youtube.com/watch?v=${fallbackId}`, "youtube");
                callback({ result: `Playing "${cleanQ}" on YouTube.` });
              }
            } else {
              navigateToUrl(`search://${encodeURIComponent(query)}`, query, "search");
              callback({ result: `Showing live search results for "${query}".` });
            }
            break;
          }
          case "browserGoBack": {
            handleBack();
            callback({ result: "Navigated back." });
            break;
          }
          case "browserTabAction": {
            const { action: tabAction, url: startUrl, tabId } = args;
            if (tabAction === "new") {
              handleNewTab(startUrl || "about:blank");
              callback({ result: "Opened a new browser tab." });
            } else if (tabAction === "close") {
              handleCloseTab(tabId || activeTabIdRef.current);
              callback({ result: "Closed the tab." });
            } else if (tabAction === "switch" && tabId) {
              setActiveTabId(tabId);
              callback({ result: "Switched tab." });
            } else {
              callback({ result: "Tab action handled." });
            }
            break;
          }
          case "browserScroll": {
            const direction = args.direction || "down";
            const amount = args.amount || 400;
            try {
              iframeRef.current?.contentWindow?.scrollBy({
                top: direction === "down" ? amount : -amount,
                behavior: "smooth",
              });
            } catch {}
            callback({ result: `Scrolled ${direction}.` });
            break;
          }
          case "browserMediaControl": {
            const action = String(args.action || "");
            const value = args.value;
            const iframe = iframeRef.current;
            if (iframe?.contentWindow) {
              const funcMap: Record<string, { func: string; args: any[] }> = {
                play: { func: "playVideo", args: [] },
                pause: { func: "pauseVideo", args: [] },
                mute: { func: "mute", args: [] },
                unmute: { func: "unMute", args: [] },
                volume: { func: "setVolume", args: [Number(value ?? 70)] },
              };
              const cmd = funcMap[action];
              if (cmd) {
                iframe.contentWindow.postMessage(JSON.stringify({ event: "command", ...cmd }), "*");
              }
              if (action === "fullscreen") setIsFullscreen(true);
              if (action === "exit_fullscreen") setIsFullscreen(false);
              callback({ result: `Executed YouTube media command: ${action}.` });
            } else {
              callback({ error: "No active video player." });
            }
            break;
          }
          case "browserClick": {
            const selector = String(args.selector || "");
            const vid = selector.startsWith("video-") ? selector.replace("video-", "") : extractYouTubeVideoId(selector);
            if (vid) {
              navigateToUrl(buildYouTubeEmbedUrl(vid), `https://youtube.com/watch?v=${vid}`, "youtube");
              callback({ result: `Playing video ${vid}.` });
            } else if (selector.startsWith("http")) {
              navigateToUrl(selector);
              callback({ result: `Opening ${selector}.` });
            } else {
              callback({ result: `Selected ${args.description || selector}.` });
            }
            break;
          }
          case "browserType": {
            const textVal = String(args.text || "");
            setInputValue(textVal);
            navigateToUrl(textVal);
            callback({ result: `Entered and navigated to "${textVal}".` });
            break;
          }
          default:
            callback({ error: `Unknown browser action ${type}.` });
        }
      } catch (err: any) {
        callback({ error: `Browser error: ${err?.message || err}` });
      }
    };

    runVoiceAutomation();
  }, [actionTrigger, navigateToUrl, handleBack, handleNewTab, handleCloseTab]);

  const handleAddressSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (inputValue.trim()) {
      navigateToUrl(inputValue);
    }
  };

  const handleRefresh = () => {
    if (!activeTab || activeTab.mode === "start") return;
    if (activeTab.mode === "search" && activeTab.searchQuery) {
      runLiveWebSearch(activeTab.searchQuery);
      return;
    }
    if (iframeRef.current) {
      loadStartRef.current = Date.now();
      setDiagnosticStatus("analyzing");
      iframeRef.current.src = getRenderUrl(activeTab.url);
    }
  };

  const getRenderUrl = (urlStr: string) => {
    if (!urlStr || urlStr === "about:blank" || urlStr.startsWith("search://")) return "about:blank";
    if (urlStr.includes("youtube.com/embed")) return urlStr;
    const vId = extractYouTubeVideoId(urlStr);
    if (vId) return buildYouTubeEmbedUrl(vId);
    return `/api/web-proxy?url=${encodeURIComponent(urlStr)}`;
  };

  const getExternalOpenUrl = () => {
    if (!activeTab || activeTab.mode === "start") return "";
    if (activeTab.mode === "search" && activeTab.searchQuery) {
      return `https://www.google.com/search?q=${encodeURIComponent(activeTab.searchQuery)}`;
    }
    return activeTab.displayUrl || activeTab.url;
  };

  const handleIframeLoadComplete = () => {
    if (loadTimeoutRef.current) {
      clearTimeout(loadTimeoutRef.current);
      loadTimeoutRef.current = null;
    }
    if (!activeTab) return;

    setLoadTimeMs(Date.now() - loadStartRef.current);
    setDiagnosticStatus("secure");
    setTabs((prev) => prev.map((t) => (t.id === activeTab.id ? { ...t, isLoading: false } : t)));

    try {
      const doc = iframeRef.current?.contentDocument;
      if (doc) {
        const bodyTxt = doc.body?.innerText || "";
        if (bodyTxt.includes("DELILAH Web Proxy Error")) {
          setDiagnosticStatus("error");
          setDiagnosticReason(bodyTxt.slice(0, 260));
        } else if (doc.title && activeTab.mode === "web") {
          setTabs((prev) => prev.map((t) => (t.id === activeTab.id ? { ...t, title: doc.title.slice(0, 40) } : t)));
        }
      }
    } catch {}
  };

  const playYouTubeVideo = (video: SearchResultPayload["videos"][number]) => {
    const embedUrl = buildYouTubeEmbedUrl(video.videoId);
    const watchUrl = `https://youtube.com/watch?v=${video.videoId}`;
    navigateToUrl(embedUrl, watchUrl, "youtube");
    setTabs((prev) =>
      prev.map((t) => (t.id === activeTabIdRef.current ? { ...t, title: video.title || "YouTube Player" } : t))
    );
  };

  return (
    <div
      id="universal-web-browser-hud"
      className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-5 bg-slate-950/90 backdrop-blur-2xl text-left select-none"
    >
      <div
        className={`relative w-full flex flex-col rounded-3xl border border-white/10 bg-slate-900/95 shadow-[0_0_90px_rgba(99,102,241,0.3)] overflow-hidden transition-all duration-300 ${
          isFullscreen ? "h-full max-w-full rounded-none" : "max-w-6xl h-[94dvh] sm:h-[90dvh]"
        }`}
      >
        {/* 1. TAB BAR */}
        <div className="relative z-10 px-3 sm:px-4 pt-2.5 pb-0 border-b border-white/5 bg-slate-950/85 flex items-end justify-between gap-2">
          <div className="flex items-center gap-1 overflow-x-auto scrollbar-none max-w-[70%]">
            {tabs.map((tab) => {
              const isActive = tab.id === activeTab?.id;
              return (
                <div
                  key={tab.id}
                  onClick={() => setActiveTabId(tab.id)}
                  className={`flex items-center gap-1.5 px-3 py-2 rounded-t-xl transition cursor-pointer text-xs select-none ${
                    isActive
                      ? "bg-slate-900 border border-b-transparent border-white/10 text-white font-semibold"
                      : "text-slate-400 hover:text-slate-200 hover:bg-white/5"
                  }`}
                >
                  {tab.mode === "youtube" ? (
                    <Film size={12} className="text-red-400 shrink-0" />
                  ) : tab.mode === "search" ? (
                    <Search size={12} className="text-cyan-400 shrink-0" />
                  ) : tab.favicon ? (
                    <img
                      src={tab.favicon}
                      alt=""
                      className="w-3.5 h-3.5 rounded-sm object-cover shrink-0"
                      onError={(e) => {
                        (e.currentTarget as HTMLElement).style.display = "none";
                      }}
                    />
                  ) : (
                    <Globe size={12} className={tab.isLoading ? "animate-spin text-indigo-400 shrink-0" : "text-slate-400 shrink-0"} />
                  )}

                  <span className="truncate max-w-[120px] font-sans text-[11px]">{tab.title}</span>

                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      handleCloseTab(tab.id);
                    }}
                    className="p-0.5 rounded hover:bg-white/10 text-slate-500 hover:text-white cursor-pointer"
                  >
                    <X size={11} />
                  </button>
                </div>
              );
            })}

            <button
              onClick={() => handleNewTab("about:blank")}
              className="p-1.5 mb-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/5 text-slate-400 hover:text-white cursor-pointer"
              title="New Tab"
            >
              <Plus size={13} />
            </button>
          </div>

          <div className="flex items-center gap-1.5 pb-2 shrink-0">
            {activeTab?.mode === "youtube" && ytResults.length > 0 && (
              <button
                onClick={() => setShowYtSidebar((v) => !v)}
                className={`flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[10px] font-mono cursor-pointer transition ${
                  showYtSidebar
                    ? "bg-red-500/20 border-red-400/40 text-red-200"
                    : "bg-white/5 border-white/10 text-slate-300 hover:text-white"
                }`}
              >
                <ListVideo size={12} />
                <span className="hidden sm:inline">Videos ({ytResults.length})</span>
              </button>
            )}

            <button
              onClick={() => setShowDebugPanel(!showDebugPanel)}
              className={`hidden sm:flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[10px] font-mono cursor-pointer transition ${
                showDebugPanel
                  ? "bg-amber-950/30 border-amber-500/30 text-amber-300"
                  : "bg-white/5 border-white/5 text-slate-400 hover:text-white"
              }`}
            >
              <Terminal size={11} />
              <span>INFO</span>
            </button>

            <button
              onClick={() => setIsFullscreen(!isFullscreen)}
              className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/5 text-slate-400 hover:text-white cursor-pointer"
              title={isFullscreen ? "Exit Fullscreen" : "Fullscreen"}
            >
              {isFullscreen ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
            </button>

            <button
              onClick={onClose}
              className="p-1.5 px-2.5 rounded-lg bg-rose-950/40 hover:bg-rose-900/60 border border-rose-500/30 text-rose-200 hover:text-white transition font-mono text-xs cursor-pointer flex items-center gap-1"
            >
              <X size={13} />
              <span className="hidden sm:inline">Close</span>
            </button>
          </div>
        </div>

        {/* 2. NAVIGATION & SMART ADDRESS BAR */}
        <div className="relative z-10 px-3 sm:px-4 py-2 border-b border-white/5 bg-slate-900/95 flex items-center gap-2">
          <div className="flex items-center gap-1 shrink-0">
            <button
              onClick={handleBack}
              disabled={!activeTab || activeTab.currentIndex <= 0}
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/5 disabled:opacity-25 cursor-pointer"
              title="Back"
            >
              <ArrowLeft size={15} />
            </button>
            <button
              onClick={handleForward}
              disabled={!activeTab || activeTab.currentIndex >= activeTab.history.length - 1}
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/5 disabled:opacity-25 cursor-pointer"
              title="Forward"
            >
              <ArrowRight size={15} />
            </button>
            <button
              onClick={handleRefresh}
              disabled={!activeTab || activeTab.mode === "start"}
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/5 disabled:opacity-25 cursor-pointer"
              title="Refresh"
            >
              <RefreshCw size={13} className={activeTab?.isLoading || searchLoading ? "animate-spin text-indigo-400" : ""} />
            </button>
            <button
              onClick={() => navigateToUrl("about:blank")}
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/5 cursor-pointer"
              title="Start Page"
            >
              <Home size={14} />
            </button>
          </div>

          <form onSubmit={handleAddressSubmit} className="flex-1 relative flex items-center">
            <div className="absolute left-2.5 flex items-center pointer-events-none">
              {activeTab?.mode === "youtube" ? (
                <span className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-red-500/20 text-red-300 text-[9px] font-mono font-bold">
                  <Play size={8} fill="currentColor" /> YT
                </span>
              ) : activeTab?.mode === "search" ? (
                <span className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-300 text-[9px] font-mono font-bold">
                  <Search size={8} /> SEARCH
                </span>
              ) : activeTab?.mode === "web" ? (
                <span className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[9px] font-mono font-bold">
                  <Shield size={8} /> WEB
                </span>
              ) : (
                <Globe size={13} className="text-slate-500" />
              )}
            </div>

            <input
              type="text"
              value={inputValue}
              onChange={(e) => setInputValue(e.target.value)}
              placeholder="Search anything, enter URL (wikipedia.org), or 'play Arijit Singh'..."
              className="w-full py-1.5 pl-16 sm:pl-20 pr-14 rounded-xl border border-white/10 bg-slate-950/90 text-slate-100 placeholder-slate-500 text-xs focus:outline-none focus:border-indigo-400 font-mono"
            />

            <button
              type="submit"
              className="absolute right-1.5 px-2.5 py-0.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-[10px] font-mono uppercase font-bold text-white cursor-pointer"
            >
              Go
            </button>
          </form>

          {getExternalOpenUrl() && (
            <button
              onClick={() => window.open(getExternalOpenUrl(), "_blank", "noopener,noreferrer")}
              className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 hover:text-white cursor-pointer shrink-0"
              title="Open in Native Browser Tab"
            >
              <ExternalLink size={14} />
            </button>
          )}
        </div>

        {/* 3. CORE VIEWPORT */}
        <div className="relative z-10 flex-1 flex overflow-hidden">
          <div className="flex-1 flex flex-col overflow-hidden bg-[#07080f] relative">
            {/* A. START DASHBOARD */}
            {!activeTab || activeTab.mode === "start" || activeTab.url === "about:blank" ? (
              <div className="flex-1 overflow-y-auto p-5 sm:p-10 flex flex-col items-center space-y-7 text-center custom-scrollbar">
                <div className="space-y-3 max-w-xl mt-2">
                  <div className="mx-auto w-12 h-12 rounded-2xl bg-indigo-500/15 border border-indigo-500/25 flex items-center justify-center">
                    <Compass size={24} className="text-indigo-400" />
                  </div>
                  <h3 className="text-base sm:text-lg font-bold font-mono tracking-wider text-white uppercase">
                    DELILAH Web &amp; YouTube Navigator
                  </h3>
                  <p className="text-xs text-slate-400 max-w-md mx-auto">
                    Search live news &amp; web articles, open any website, or play any YouTube song/video directly inside DELILAH.
                  </p>

                  <form onSubmit={handleAddressSubmit} className="relative w-full max-w-lg mx-auto pt-1">
                    <input
                      type="text"
                      value={inputValue}
                      onChange={(e) => setInputValue(e.target.value)}
                      placeholder="Search the web, paste URL, or type 'play Kesariya'..."
                      className="w-full py-2.5 pl-10 pr-20 rounded-2xl border border-indigo-500/35 bg-slate-950 text-slate-100 placeholder-slate-500 text-sm focus:outline-none focus:border-indigo-400 shadow-xl"
                    />
                    <Search size={15} className="absolute left-3.5 top-4 text-indigo-400" />
                    <button
                      type="submit"
                      className="absolute right-2 top-2.5 px-3 py-1 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-mono font-semibold cursor-pointer"
                    >
                      Go
                    </button>
                  </form>
                </div>

                <div className="w-full max-w-3xl space-y-3 text-left">
                  <span className="text-xs font-mono font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                    <Layers size={13} className="text-indigo-400" /> Quick Launch
                  </span>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    {[
                      { name: "Wikipedia", url: "https://en.wikipedia.org/wiki/Main_Page", desc: "Encyclopedia", icon: <BookOpen size={14} />, cls: "border-emerald-500/25 bg-emerald-950/20 text-emerald-300" },
                      { name: "Hacker News", url: "https://news.ycombinator.com", desc: "Tech & Startups", icon: <Code2 size={14} />, cls: "border-orange-500/25 bg-orange-950/20 text-orange-300" },
                      { name: "Bangladesh News", url: "Bangladesh news today", desc: "Live Headlines", icon: <Newspaper size={14} />, cls: "border-cyan-500/25 bg-cyan-950/20 text-cyan-300" },
                      { name: "YouTube Lofi", url: "https://youtube.com/watch?v=jfKfPfyJRdk", desc: "24/7 Chill Beats", icon: <Music size={14} />, cls: "border-rose-500/25 bg-rose-950/20 text-rose-300" },
                      { name: "MDN Web Docs", url: "https://developer.mozilla.org/en-US/", desc: "Dev Reference", icon: <Sparkles size={14} />, cls: "border-blue-500/25 bg-blue-950/20 text-blue-300" },
                      { name: "BBC World", url: "https://www.bbc.com/news", desc: "World News", icon: <Globe size={14} />, cls: "border-red-500/25 bg-red-950/20 text-red-300" },
                      { name: "GitHub", url: "https://github.com/explore", desc: "Repositories", icon: <Code2 size={14} />, cls: "border-purple-500/25 bg-purple-950/20 text-purple-300" },
                      { name: "Arijit Singh Mix", url: "play Arijit Singh hit songs", desc: "YouTube Search", icon: <Tv size={14} />, cls: "border-pink-500/25 bg-pink-950/20 text-pink-300" },
                    ].map((b) => (
                      <button
                        key={b.name}
                        type="button"
                        onClick={() => navigateToUrl(b.url)}
                        className={`p-3 rounded-2xl border ${b.cls} hover:brightness-125 cursor-pointer transition flex flex-col justify-between h-20 text-left group`}
                      >
                        <div className="flex items-center justify-between w-full">
                          <span>{b.icon}</span>
                          <ChevronRight size={12} className="opacity-40 group-hover:opacity-100" />
                        </div>
                        <div>
                          <div className="text-xs font-semibold text-white truncate">{b.name}</div>
                          <div className="text-[10px] text-slate-400 font-mono truncate">{b.desc}</div>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ) : activeTab.mode === "search" ? (
              /* B. NATIVE FAST LIVE SEARCH RESULTS VIEW (ZERO CAPTCHA / ZERO BROKEN BING PROXY!) */
              <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6 custom-scrollbar">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/10">
                  <div>
                    <div className="text-[10px] font-mono uppercase tracking-widest text-cyan-400">
                      DELILAH Live Web Search
                    </div>
                    <h3 className="text-sm sm:text-base font-semibold text-white mt-0.5">
                      Results for &ldquo;{activeTab.searchQuery}&rdquo;
                    </h3>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono">
                    <button
                      onClick={() => window.open(`https://www.google.com/search?q=${encodeURIComponent(activeTab.searchQuery || "")}`, "_blank", "noopener,noreferrer")}
                      className="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 hover:text-white flex items-center gap-1 cursor-pointer"
                    >
                      Google <ExternalLink size={10} />
                    </button>
                    <button
                      onClick={() => window.open(`https://www.bing.com/search?q=${encodeURIComponent(activeTab.searchQuery || "")}`, "_blank", "noopener,noreferrer")}
                      className="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 hover:text-white flex items-center gap-1 cursor-pointer"
                    >
                      Bing <ExternalLink size={10} />
                    </button>
                    <button
                      onClick={() => navigateToUrl(`play ${activeTab.searchQuery || ""}`)}
                      className="px-2.5 py-1 rounded-lg bg-red-500/20 hover:bg-red-500/30 border border-red-500/30 text-red-200 flex items-center gap-1 cursor-pointer"
                    >
                      <Play size={10} fill="currentColor" /> Play on YouTube
                    </button>
                  </div>
                </div>

                {searchLoading ? (
                  <div className="py-16 flex flex-col items-center justify-center gap-3 text-slate-400">
                    <div className="w-8 h-8 border-2 border-cyan-400 border-t-transparent rounded-full animate-spin" />
                    <span className="text-xs font-mono uppercase tracking-widest text-cyan-300">
                      Searching Web, News &amp; YouTube...
                    </span>
                  </div>
                ) : searchError ? (
                  <div className="p-4 rounded-2xl bg-rose-950/40 border border-rose-500/30 text-rose-200 text-xs font-mono">
                    {searchError}
                  </div>
                ) : searchResults ? (
                  <div className="space-y-6">
                    {/* Instant Answer Card */}
                    {searchResults.instantAnswer && (
                      <div className="p-4 rounded-2xl bg-gradient-to-br from-indigo-950/60 to-slate-900 border border-indigo-500/30 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10px] font-mono uppercase font-bold text-indigo-300">
                            ✨ Instant Summary • {searchResults.instantAnswer.source}
                          </span>
                          {searchResults.instantAnswer.url && (
                            <button
                              onClick={() => navigateToUrl(searchResults.instantAnswer!.url)}
                              className="text-[11px] font-mono text-cyan-300 hover:underline cursor-pointer"
                            >
                              Open Article →
                            </button>
                          )}
                        </div>
                        <h4 className="text-sm font-bold text-white">{searchResults.instantAnswer.heading}</h4>
                        <p className="text-xs text-slate-300 leading-relaxed">{searchResults.instantAnswer.text}</p>
                      </div>
                    )}

                    {/* Playable YouTube Matches */}
                    {searchResults.videos.length > 0 && (
                      <div className="space-y-2.5">
                        <div className="text-xs font-mono font-bold uppercase tracking-wider text-red-300 flex items-center gap-1.5">
                          <Play size={12} fill="currentColor" /> YouTube Videos (Click to Play In-App)
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                          {searchResults.videos.map((v) => (
                            <button
                              key={v.videoId}
                              onClick={() => {
                                setYtResults(searchResults.videos);
                                setShowYtSidebar(true);
                                playYouTubeVideo(v);
                              }}
                              className="group rounded-2xl overflow-hidden bg-slate-900/90 border border-white/10 hover:border-red-400/50 transition text-left cursor-pointer flex flex-col"
                            >
                              <div className="relative aspect-video w-full bg-black overflow-hidden">
                                <img src={v.thumbnail} alt={v.title} className="w-full h-full object-cover group-hover:scale-105 transition duration-300" />
                                <div className="absolute inset-0 bg-black/30 group-hover:bg-black/10 flex items-center justify-center transition">
                                  <div className="w-9 h-9 rounded-full bg-red-600/90 flex items-center justify-center text-white shadow-lg">
                                    <Play size={15} fill="currentColor" />
                                  </div>
                                </div>
                                {v.duration && (
                                  <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/80 text-[10px] font-mono text-white">
                                    {v.duration}
                                  </span>
                                )}
                              </div>
                              <div className="p-2.5">
                                <div className="text-xs font-semibold text-white line-clamp-2 leading-snug">{v.title}</div>
                                <div className="text-[10px] text-slate-400 font-mono mt-1 truncate">
                                  {v.author} {v.views ? `• ${v.views}` : ""}
                                </div>
                              </div>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Live News Headlines */}
                    {searchResults.newsResults.length > 0 && (
                      <div className="space-y-2">
                        <div className="text-xs font-mono font-bold uppercase tracking-wider text-amber-300 flex items-center gap-1.5">
                          <Newspaper size={13} /> Latest News Headlines
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                          {searchResults.newsResults.map((n, i) => (
                            <div
                              key={i}
                              className="p-3 rounded-xl bg-white/[0.03] hover:bg-white/[0.06] border border-white/10 flex flex-col justify-between gap-2 transition"
                            >
                              <div className="text-xs font-semibold text-slate-100 leading-snug">{n.title}</div>
                              <div className="flex items-center justify-between text-[10px] font-mono text-slate-400">
                                <span className="truncate">{n.source} {n.pubDate ? `• ${n.pubDate.slice(0, 16)}` : ""}</span>
                                <button
                                  onClick={() => window.open(n.url, "_blank", "noopener,noreferrer")}
                                  className="text-cyan-300 hover:text-cyan-200 flex items-center gap-1 cursor-pointer shrink-0 ml-2"
                                >
                                  Read <ExternalLink size={10} />
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Web & Encyclopedia Articles (Open right inside Browser iframe!) */}
                    {searchResults.webResults.length > 0 && (
                      <div className="space-y-2">
                        <div className="text-xs font-mono font-bold uppercase tracking-wider text-emerald-300 flex items-center gap-1.5">
                          <Globe size={13} /> Web &amp; Knowledge Pages (Opens In-App)
                        </div>
                        <div className="space-y-2">
                          {searchResults.webResults.map((item, i) => (
                            <div
                              key={i}
                              onClick={() => navigateToUrl(item.url)}
                              className="p-3.5 rounded-2xl bg-white/[0.03] hover:bg-white/[0.07] border border-white/10 hover:border-cyan-400/40 cursor-pointer transition space-y-1"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-xs sm:text-sm font-semibold text-cyan-200 hover:underline">
                                  {item.title}
                                </span>
                                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white/5 text-slate-400 shrink-0">
                                  {item.source}
                                </span>
                              </div>
                              <div className="text-[10px] font-mono text-emerald-400/80 truncate">{item.url}</div>
                              {item.snippet && (
                                <p className="text-xs text-slate-300/90 leading-relaxed line-clamp-2">{item.snippet}</p>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {!searchResults.instantAnswer &&
                      searchResults.webResults.length === 0 &&
                      searchResults.newsResults.length === 0 &&
                      searchResults.videos.length === 0 && (
                        <div className="text-center py-10 text-xs text-slate-400 font-mono">
                          No instant results found — click Google or Bing above to open full results in a new tab.
                        </div>
                      )}
                  </div>
                ) : null}
              </div>
            ) : diagnosticStatus === "restricted" ? (
              /* C. RESTRICTED SITE FALLBACK */
              <div className="flex-1 w-full h-full p-6 flex flex-col items-center justify-center bg-slate-950/85 text-center">
                <div className="max-w-md p-6 rounded-3xl border border-amber-500/25 bg-slate-900/80 space-y-4">
                  <div className="mx-auto w-11 h-11 rounded-full bg-amber-500/15 border border-amber-500/30 flex items-center justify-center">
                    <Shield size={20} className="text-amber-400" />
                  </div>
                  <h3 className="text-sm font-bold font-mono text-white uppercase">Opens Best in Native Browser Tab</h3>
                  <p className="text-xs text-slate-300 leading-relaxed">
                    {diagnosticReason || "This website blocks embedded iframe previews for login security."}
                  </p>
                  <div className="flex flex-wrap gap-2 justify-center pt-1">
                    <button
                      onClick={() => window.open(getExternalOpenUrl(), "_blank", "noopener,noreferrer")}
                      className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold font-mono flex items-center gap-1.5 cursor-pointer"
                    >
                      <ExternalLink size={13} /> Open in New Tab
                    </button>
                    <button
                      onClick={() => navigateToUrl("about:blank")}
                      className="px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 text-xs font-mono cursor-pointer"
                    >
                      Start Page
                    </button>
                  </div>
                </div>
              </div>
            ) : diagnosticStatus === "error" ? (
              /* D. PROXY ERROR FALLBACK */
              <div className="flex-1 w-full h-full p-6 flex flex-col items-center justify-center bg-slate-950/85 text-center">
                <div className="max-w-md p-6 rounded-3xl border border-rose-500/25 bg-slate-900/80 space-y-4">
                  <div className="mx-auto w-11 h-11 rounded-full bg-rose-500/15 border border-rose-500/30 flex items-center justify-center">
                    <AlertCircle size={20} className="text-rose-400" />
                  </div>
                  <h3 className="text-sm font-bold font-mono text-white uppercase">Site Blocked Proxy Preview</h3>
                  <p className="text-xs text-slate-300 leading-relaxed">
                    {diagnosticReason || "This website blocks server-side proxy requests. You can launch it directly in a new tab."}
                  </p>
                  <div className="flex flex-wrap gap-2 justify-center pt-1">
                    <button
                      onClick={() => window.open(getExternalOpenUrl(), "_blank", "noopener,noreferrer")}
                      className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold font-mono flex items-center gap-1.5 cursor-pointer"
                    >
                      <ExternalLink size={13} /> Open Directly
                    </button>
                    <button
                      onClick={() => navigateToUrl("about:blank")}
                      className="px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 text-xs font-mono cursor-pointer"
                    >
                      Start Page
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              /* E. YOUTUBE HD EMBED OR PROXIED WEBPAGE IFRAME */
              <div className="flex-1 w-full h-full relative overflow-hidden">
                <iframe
                  key={`${activeTab.id}-${activeTab.url}`}
                  ref={iframeRef}
                  src={getRenderUrl(activeTab.url)}
                  onLoad={handleIframeLoadComplete}
                  className={`w-full h-full border-0 absolute inset-0 ${
                    activeTab.mode === "youtube" ? "bg-black" : "bg-white"
                  }`}
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
                  allowFullScreen
                />

                {activeTab.isLoading && (
                  <div className="absolute inset-0 bg-slate-950/75 backdrop-blur-sm flex flex-col items-center justify-center space-y-3 z-20">
                    <div className="w-9 h-9 border-2 border-indigo-400 border-t-transparent rounded-full animate-spin" />
                    <span className="font-mono text-[10px] text-indigo-200 tracking-[0.22em] font-bold uppercase">
                      Loading Page...
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* LIVE YOUTUBE RELATED VIDEOS SIDEBAR */}
          <AnimatePresence>
            {activeTab?.mode === "youtube" && showYtSidebar && ytResults.length > 0 && (
              <motion.div
                initial={{ width: 0, opacity: 0 }}
                animate={{ width: 290, opacity: 1 }}
                exit={{ width: 0, opacity: 0 }}
                className="shrink-0 hidden md:flex flex-col border-l border-white/10 bg-slate-950/95 overflow-hidden"
              >
                <div className="p-3 border-b border-white/10 flex items-center justify-between">
                  <span className="text-[11px] font-mono font-bold text-red-300 uppercase flex items-center gap-1.5">
                    <ListVideo size={13} /> Up Next ({ytResults.length})
                  </span>
                  <button onClick={() => setShowYtSidebar(false)} className="text-slate-400 hover:text-white cursor-pointer">
                    <X size={13} />
                  </button>
                </div>
                <div className="flex-1 overflow-y-auto p-2.5 space-y-2 custom-scrollbar">
                  {ytLoading && <div className="text-[10px] font-mono text-slate-400 p-2">Loading videos...</div>}
                  {ytResults.map((v) => {
                    const isCurrent = activeTab.url.includes(v.videoId);
                    return (
                      <button
                        key={v.videoId}
                        onClick={() => playYouTubeVideo(v)}
                        className={`w-full p-2 rounded-xl border text-left flex gap-2.5 items-start cursor-pointer transition ${
                          isCurrent
                            ? "bg-red-500/20 border-red-400/50"
                            : "bg-white/[0.03] hover:bg-white/[0.08] border-white/5"
                        }`}
                      >
                        <img src={v.thumbnail} alt="" className="w-20 h-12 rounded-lg object-cover shrink-0 bg-black" />
                        <div className="min-w-0 flex-1">
                          <div className="text-[11px] font-semibold text-white line-clamp-2 leading-tight">{v.title}</div>
                          <div className="text-[9px] font-mono text-slate-400 mt-1 truncate">
                            {v.author} {v.duration ? `• ${v.duration}` : ""}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* COMPACT DIAGNOSTICS DRAWER */}
          <AnimatePresence>
            {showDebugPanel && (
              <motion.div
                initial={{ width: 0, opacity: 0 }}
                animate={{ width: 270, opacity: 1 }}
                exit={{ width: 0, opacity: 0 }}
                className="shrink-0 flex flex-col border-l border-white/10 bg-slate-950/95 overflow-hidden"
              >
                <div className="p-4 space-y-3 text-[11px] font-mono text-slate-300">
                  <div className="flex items-center justify-between border-b border-white/10 pb-2">
                    <span className="font-bold text-amber-300 flex items-center gap-1.5">
                      <Terminal size={12} /> Browser Info
                    </span>
                    <button onClick={() => setShowDebugPanel(false)} className="text-slate-400 hover:text-white cursor-pointer">
                      <X size={12} />
                    </button>
                  </div>
                  <div><span className="text-slate-500">Mode:</span> <span className="text-indigo-300 uppercase">{activeTab?.mode}</span></div>
                  <div><span className="text-slate-500">URL:</span> <span className="break-all text-slate-200">{activeTab?.displayUrl || "Start"}</span></div>
                  <div><span className="text-slate-500">Load:</span> <span className="text-emerald-400">{loadTimeMs} ms</span></div>
                  <div><span className="text-slate-500">Tabs:</span> {tabs.length}</div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* 4. FOOTER STATUS BAR */}
        <div className="relative z-10 px-4 py-1.5 border-t border-white/5 bg-slate-950/85 flex items-center justify-between text-[10px] font-mono text-slate-400">
          <div className="flex items-center gap-2 min-w-0">
            <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${activeTab?.isLoading || searchLoading ? "bg-amber-400 animate-ping" : "bg-emerald-400"}`} />
            <span className="truncate">{activeTab?.displayUrl || "Start Dashboard"}</span>
          </div>
          <span className="text-slate-500 shrink-0 ml-2">DELILAH BROWSER</span>
        </div>
      </div>
    </div>
  );
};
