"use client";
// Voice for think-aloud practice, using the browser's built-in speech engines
// (no extra service or cost): speak your approach, hear the interviewer reply.
import { useCallback, useEffect, useRef, useState } from "react";

export function useVoice(onText: (text: string) => void) {
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [readAloud, setReadAloud] = useState(false);
  const rec = useRef<any>(null);
  const cb = useRef(onText);
  cb.current = onText;

  useEffect(() => {
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR) return;
    const r = new SR();
    r.lang = "en-IN";
    r.continuous = true;
    r.interimResults = false;
    r.onresult = (e: any) => {
      for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i].isFinal) cb.current(e.results[i][0].transcript.trim());
    };
    r.onend = () => setListening(false);
    rec.current = r;
    setSupported(true);
    return () => { try { r.stop(); } catch { /* already stopped */ } };
  }, []);

  const toggleListen = useCallback(() => {
    if (!rec.current) return;
    if (listening) { rec.current.stop(); setListening(false); }
    else { try { rec.current.start(); setListening(true); } catch { /* already running */ } }
  }, [listening]);

  const speak = useCallback((text: string) => {
    if (!("speechSynthesis" in window)) return;
    const u = new SpeechSynthesisUtterance(text.replace(/^Hint \d\/\d: /, "Hint. "));
    u.lang = "en-IN";
    u.rate = 1.05;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(u);
  }, []);

  const toggleReadAloud = useCallback(() => {
    setReadAloud((v) => { if (v && "speechSynthesis" in window) window.speechSynthesis.cancel(); return !v; });
  }, []);

  return { supported, listening, toggleListen, readAloud, toggleReadAloud, speak };
}
