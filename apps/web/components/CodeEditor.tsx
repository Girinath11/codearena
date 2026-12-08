"use client";
// Collaborative code editor: CodeMirror 6 bound to a Yjs document that is synced
// through the collab server. It also records editor behaviour for the Stuck
// Detector and the Integrity Guard (counts and timings only, never keystrokes).

import { useEffect, useRef } from "react";
import * as Y from "yjs";
import { WebsocketProvider } from "y-websocket";
import { yCollab } from "y-codemirror.next";
import { basicSetup } from "codemirror";
import { EditorView, keymap } from "@codemirror/view";
import { EditorState, Compartment } from "@codemirror/state";
import { indentWithTab } from "@codemirror/commands";
import { python } from "@codemirror/lang-python";
import { javascript } from "@codemirror/lang-javascript";
import { cpp } from "@codemirror/lang-cpp";
import { java } from "@codemirror/lang-java";
import { oneDark } from "@codemirror/theme-one-dark";
import { COLLAB_URL, type LanguageId } from "../lib/api";
import { useTheme, type Theme } from "../lib/theme";

// Light editor matches the app; dark uses One Dark.
const lightTheme = EditorView.theme({
  "&": { backgroundColor: "var(--panel)", color: "var(--text)" },
  ".cm-gutters": { backgroundColor: "var(--panel-2)", color: "var(--muted)", border: "none" },
  ".cm-activeLine": { backgroundColor: "color-mix(in srgb, var(--accent) 6%, transparent)" },
  ".cm-activeLineGutter": { backgroundColor: "color-mix(in srgb, var(--accent) 10%, transparent)" },
  "&.cm-focused .cm-cursor": { borderLeftColor: "var(--accent)" },
});
const themeExt = (t: Theme) => (t === "dark" ? oneDark : lightTheme);

const langExt = (l: LanguageId) => (l === "python" ? python() : l === "cpp" ? cpp() : l === "java" ? java() : javascript());

export type Signal =
  | { type: "paste"; chars: number; t: number }
  | { type: "typing"; chars: number; ms: number; t: number }
  | { type: "blur"; ms: number; t: number };

export type EditorHandle = {
  getCode: () => string;
  replaceCode: (code: string) => void;
  meta: Y.Map<any>;
  // Behaviour since the last call: used by the Stuck Detector and Integrity Guard.
  takeTelemetry: () => { activity: { idle_seconds: number; edits_per_min: number; delete_ratio: number; code_growth_chars: number }; signals: Signal[] };
};

type Props = {
  roomId: string;
  token: string;
  user: { name: string; color: string };
  language: LanguageId;
  readOnly?: boolean;
  onReady: (h: EditorHandle) => void;
  onPeers: (peers: { name: string; color: string }[]) => void;
  onStatus: (s: string) => void;
  onSynced: () => void;
};

export default function CodeEditor({ roomId, token, user, language, readOnly, onReady, onPeers, onStatus, onSynced }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const langComp = useRef(new Compartment());
  const themeComp = useRef(new Compartment());
  const { theme } = useTheme();

  useEffect(() => {
    const doc = new Y.Doc();
    const provider = new WebsocketProvider(COLLAB_URL, roomId, doc, { params: { token } });
    const ytext = doc.getText("code");
    const meta = doc.getMap("meta");
    provider.awareness.setLocalStateField("user", { name: user.name, color: user.color, colorLight: user.color + "33" });
    provider.on("status", (e: { status: string }) => onStatus(e.status));
    let syncedOnce = false;
    provider.on("sync", (isSynced: boolean) => { if (isSynced && !syncedOnce) { syncedOnce = true; onSynced(); } });
    const reportPeers = () => {
      const peers: { name: string; color: string }[] = [];
      provider.awareness.getStates().forEach((s) => { if (s.user) peers.push(s.user); });
      onPeers(peers);
    };
    provider.awareness.on("change", reportPeers);

    // ---- behaviour tracking ----
    let lastEdit = Date.now();
    const edits: { t: number; del: boolean }[] = [];
    const lengths: { t: number; len: number }[] = [];
    let signals: Signal[] = [];
    let burst = { chars: 0, start: 0, last: 0 };
    const flushBurst = () => {
      if (burst.chars >= 20) signals.push({ type: "typing", chars: burst.chars, ms: Math.max(1, burst.last - burst.start), t: burst.start });
      burst = { chars: 0, start: 0, last: 0 };
    };
    let blurAt = 0;
    const onBlur = () => { blurAt = Date.now(); };
    const onFocus = () => { if (blurAt) { signals.push({ type: "blur", ms: Date.now() - blurAt, t: blurAt }); blurAt = 0; } };
    window.addEventListener("blur", onBlur);
    window.addEventListener("focus", onFocus);

    const tracker = EditorView.updateListener.of((u) => {
      for (const tr of u.transactions) {
        if (!tr.docChanged) continue;
        // Only this person's own edits count: remote edits arrive without a user event.
        const isType = tr.isUserEvent("input.type") || tr.isUserEvent("input.complete");
        const isPaste = tr.isUserEvent("input.paste") || tr.isUserEvent("input.drop");
        const isDelete = tr.isUserEvent("delete");
        if (!isType && !isPaste && !isDelete && !tr.isUserEvent("undo") && !tr.isUserEvent("redo")) continue;
        const now = Date.now();
        lastEdit = now;
        edits.push({ t: now, del: isDelete });
        let inserted = 0;
        tr.changes.iterChanges((_a, _b, _c, _d, text) => { inserted += text.length; });
        if (isPaste) { flushBurst(); signals.push({ type: "paste", chars: inserted, t: now }); }
        if (isType) {
          if (burst.chars && now - burst.last > 2000) flushBurst();
          if (!burst.chars) burst.start = now;
          burst.chars += inserted;
          burst.last = now;
        }
      }
    });

    const state = EditorState.create({
      doc: ytext.toString(),
      extensions: [
        basicSetup,
        keymap.of([indentWithTab]),
        themeComp.current.of(themeExt(document.documentElement.dataset.theme === "dark" ? "dark" : "light")),
        langComp.current.of(langExt(language)),
        EditorState.readOnly.of(!!readOnly),
        yCollab(ytext, provider.awareness),
        tracker,
        EditorView.theme({ "&": { height: "100%" } }),
      ],
    });
    const view = new EditorView({ state, parent: host.current! });
    viewRef.current = view;
    (host.current as any).__view = view; // handle for automated browser tests

    onReady({
      getCode: () => ytext.toString(),
      replaceCode: (code) => doc.transact(() => { ytext.delete(0, ytext.length); ytext.insert(0, code); }),
      meta,
      takeTelemetry: () => {
        const now = Date.now();
        if (burst.chars && now - burst.last > 2000) flushBurst();
        while (edits.length && now - edits[0].t > 120_000) edits.shift();
        lengths.push({ t: now, len: ytext.length });
        while (lengths.length > 1 && now - lengths[0].t > 125_000) lengths.shift();
        const out = {
          activity: {
            idle_seconds: (now - lastEdit) / 1000,
            edits_per_min: edits.length / 2,
            delete_ratio: edits.length ? edits.filter((e) => e.del).length / edits.length : 0,
            code_growth_chars: ytext.length - lengths[0].len,
          },
          signals,
        };
        signals = [];
        return out;
      },
    });

    return () => {
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("focus", onFocus);
      view.destroy();
      provider.destroy();
      doc.destroy();
    };
    // The editor is created once per room; language changes are handled below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomId, token]);

  useEffect(() => {
    viewRef.current?.dispatch({ effects: langComp.current.reconfigure(langExt(language)) });
  }, [language]);
  useEffect(() => {
    viewRef.current?.dispatch({ effects: themeComp.current.reconfigure(themeExt(theme)) });
  }, [theme]);

  return <div className="editor-wrap" ref={host} />;
}
