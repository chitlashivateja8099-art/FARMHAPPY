import { useEffect, useRef, useState } from "react";
import {
  Languages,
  Loader2,
  Mic,
  MicOff,
  Send,
  Sparkles,
  Volume2,
  X,
} from "lucide-react";
import {
  askSarvamAssistant,
  synthesizeWithBulbul,
  transcribeWithSaaras,
  translateWithMayura,
  type SarvamChatMessage,
} from "../services/sarvamService";
import type { PortalMode } from "../types";

interface SarvamAssistantDrawerProps {
  portal: PortalMode;
  contextSummary?: string;
}

type LangOption = "auto" | "en-IN" | "hi-IN" | "te-IN";

const QUICK_PROMPTS: Record<PortalMode, Record<LangOption, string[]>> = {
  farmer: {
    auto: [
      "How do I improve cotton cleanliness for Grade A?",
      "టమోటా పంటకు ఉత్తమ నీటి పారుదల సమయం ఏది?",
      "गेहूं को नमी से कैसे बचाएं?",
    ],
    "en-IN": [
      "How do I prepare cotton for Grade A grading?",
      "Best drip irrigation schedule for tomatoes?",
      "Tips for storing onions without moisture damage?",
    ],
    "hi-IN": [
      "कपास को ग्रेड A के लिए कैसे साफ रखें?",
      "टमाटर की फसल के लिए सही सिंचाई समय क्या है?",
      "प्याज को नमी से बचाने के उपाय बताएं।",
    ],
    "te-IN": [
      "పత్తి గ్రేడ్ A రావడానికి ఏ జాగ్రత్తలు తీసుకోవాలి?",
      "టమోటా పంటకు డ్రిప్ నీటి పారుదల సమయం చెప్పండి.",
      "ఉల్లిపాయలు తేమ లేకుండా నిల్వ చేయడం ఎలా?",
    ],
  },
  buyer: {
    auto: [
      "How do I pick the freshest Alphonso mangoes?",
      "తాజా టమోటాలు ఎలా గుర్తించాలి?",
      "सब्जियों को ज़्यादा दिन ताज़ा कैसे रखें?",
    ],
    "en-IN": [
      "How do I choose fresh tomatoes and mangoes?",
      "Best way to store spinach and leafy greens?",
      "How does booking a farm visit work?",
    ],
    "hi-IN": [
      "ताज़े आम और टमाटर की पहचान कैसे करें?",
      "पालक को ज़्यादा समय तक ताज़ा कैसे रखें?",
      "फार्म विज़िट कैसे बुक करें?",
    ],
    "te-IN": [
      "తాజా మామిడి పండ్లను ఎలా ఎంచుకోవాలి?",
      "పాలకూర తాజాగా నిల్వ చేయడం ఎలా?",
      "ఫార్మ్ విజిట్ ఎలా బుక్ చేయాలి?",
    ],
  },
};

export function SarvamAssistantDrawer({ portal, contextSummary }: SarvamAssistantDrawerProps) {
  const [open, setOpen] = useState(false);
  const [language, setLanguage] = useState<LangOption>("auto");
  const [messages, setMessages] = useState<SarvamChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [speakingIdx, setSpeakingIdx] = useState<number | null>(null);
  const [translatingIdx, setTranslatingIdx] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const isFarmer = portal === "farmer";
  const accentBg = isFarmer ? "bg-[#1B5E20] hover:bg-[#144A18]" : "bg-[#0F4C81] hover:bg-[#0A3A63]";
  const badgeColor = isFarmer ? "bg-[#F59E0B] text-[#17261A]" : "bg-[#0EA5E9] text-[#082F49]";
  const borderAccent = isFarmer ? "border-[#1B5E20]/25" : "border-[#0284C7]/30";

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, busy]);

  // Stop active microphone stream & audio playback when drawer closes or unmounts
  useEffect(() => {
    if (open) return;
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      mediaRecorderRef.current.stop();
    }
    mediaRecorderRef.current = null;
    setRecording(false);
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    setSpeakingIdx(null);
  }, [open]);

  useEffect(() => {
    return () => {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
        mediaRecorderRef.current.stop();
      }
      if (audioRef.current) {
        audioRef.current.pause();
      }
    };
  }, []);

  const sendText = async (textInput: string) => {
    const text = textInput.trim();
    if (!text || busy) return;
    setErrorMsg(null);
    const nextHistory: SarvamChatMessage[] = [...messages, { role: "user", content: text }];
    setMessages(nextHistory);
    setDraft("");
    setBusy(true);
    try {
      const { reply } = await askSarvamAssistant({
        role: portal,
        language,
        messages: nextHistory,
        context: contextSummary,
      });
      setMessages((prev) => [...prev, { role: "assistant", content: reply }]);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "Unable to reach Sarvam AI Assistant. Check SARVAM_API_KEY in root .env."
      );
    } finally {
      setBusy(false);
    }
  };

  const toggleRecording = async () => {
    setErrorMsg(null);
    if (recording && mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
      setRecording(false);
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setErrorMsg("Microphone recording is not supported in this browser.");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      chunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" });
        if (blob.size < 200) return;
        setTranscribing(true);
        try {
          const { transcript } = await transcribeWithSaaras({
            audioBlob: blob,
            languageCode: language,
          });
          if (transcript) {
            await sendText(transcript);
          } else {
            setErrorMsg("Could not hear speech clearly. Please try again.");
          }
        } catch (err) {
          setErrorMsg(err instanceof Error ? err.message : "Speech recognition failed.");
        } finally {
          setTranscribing(false);
        }
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecording(true);
    } catch {
      setErrorMsg("Microphone access denied. Allow mic permission to use voice input.");
    }
  };

  const handleSpeak = async (idx: number, text: string) => {
    setErrorMsg(null);
    setSpeakingIdx(idx);
    try {
      const ttsLang: "en-IN" | "hi-IN" | "te-IN" =
        language === "hi-IN"
          ? "hi-IN"
          : language === "te-IN"
            ? "te-IN"
            : /[\u0C00-\u0C7F]/.test(text)
              ? "te-IN"
              : /[\u0900-\u097F]/.test(text)
                ? "hi-IN"
                : "en-IN";
      const { audioDataUrl } = await synthesizeWithBulbul({ text, languageCode: ttsLang });
      if (audioRef.current) {
        audioRef.current.pause();
      }
      const audio = new Audio(audioDataUrl);
      audioRef.current = audio;
      audio.onended = () => setSpeakingIdx(null);
      audio.onerror = () => setSpeakingIdx(null);
      await audio.play();
    } catch (err) {
      setSpeakingIdx(null);
      setErrorMsg(err instanceof Error ? err.message : "Voice playback failed.");
    }
  };

  const handleTranslate = async (idx: number, text: string, target: "en-IN" | "hi-IN" | "te-IN") => {
    setErrorMsg(null);
    setTranslatingIdx(idx);
    try {
      const { translatedText } = await translateWithMayura({
        text,
        sourceLanguageCode: "auto",
        targetLanguageCode: target,
      });
      if (translatedText) {
        setMessages((prev) =>
          prev.map((m, i) => (i === idx ? { ...m, content: translatedText } : m))
        );
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Translation failed.");
    } finally {
      setTranslatingIdx(null);
    }
  };

  return (
    <>
      {/* Floating Launcher Button */}
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Open Sarvam AI Assistant"
        className={`fixed bottom-5 right-5 z-40 px-4 min-h-[50px] rounded-full text-white shadow-xl flex items-center gap-2 text-xs sm:text-sm font-semibold cursor-pointer transition-transform hover:scale-105 ${accentBg}`}
      >
        <Sparkles className={`w-4 h-4 ${isFarmer ? "text-[#FBBF24]" : "text-[#38BDF8]"}`} />
        <span>{isFarmer ? "Farmer AI" : "Buyer AI"}</span>
        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${badgeColor}`}>
          EN / हि / తె
        </span>
      </button>

      {open && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/45 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-label="HappyFarm Sarvam AI Multilingual Assistant"
        >
          <div className="fixed inset-0" onClick={() => setOpen(false)} aria-hidden="true" />
          <aside className={`relative w-full max-w-md bg-white h-full flex flex-col shadow-2xl border-l ${borderAccent}`}>
            {/* Header */}
            <div className={`px-4 py-3.5 text-white flex items-center justify-between gap-3 ${isFarmer ? "bg-[#1B5E20]" : "bg-[#0F4C81]"}`}>
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-white/80 flex items-center gap-1">
                  <Sparkles className="w-3 h-3" /> Sarvam AI · 105B · Saaras · Bulbul
                </p>
                <h2 className="font-display text-lg font-semibold leading-tight">
                  {isFarmer ? "Farmer AI Assistant" : "Buyer AI Assistant"}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="min-h-[38px] min-w-[38px] rounded-lg bg-white/15 hover:bg-white/25 flex items-center justify-center cursor-pointer"
                aria-label="Close AI Assistant"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Language Selector */}
            <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-slate-600 inline-flex items-center gap-1">
                <Languages className="w-3.5 h-3.5" /> Language:
              </span>
              <div className="flex items-center gap-1">
                {(
                  [
                    ["auto", "Auto"],
                    ["en-IN", "English"],
                    ["hi-IN", "हिंदी"],
                    ["te-IN", "తెలుగు"],
                  ] as Array<[LangOption, string]>
                ).map(([code, label]) => (
                  <button
                    key={code}
                    type="button"
                    onClick={() => setLanguage(code)}
                    className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer transition-colors ${
                      language === code
                        ? isFarmer
                          ? "bg-[#1B5E20] text-white"
                          : "bg-[#0F4C81] text-white"
                        : "bg-white border border-slate-200 text-slate-700 hover:bg-slate-100"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {/* Messages */}
            <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-[#FAF7F0]/40">
              {messages.length === 0 && (
                <div className="space-y-3 py-4">
                  <p className="text-xs text-slate-600 text-center">
                    Ask by text or voice in <strong>English, Hindi, or Telugu</strong> — powered by{" "}
                    <strong>Sarvam 105B</strong>, <strong>Saaras v4</strong>,{" "}
                    <strong>Bulbul v4-Flash</strong> &amp; <strong>Mayura v1</strong>.
                  </p>
                  <div className="space-y-2">
                    {QUICK_PROMPTS[portal][language].map((prompt) => (
                      <button
                        key={prompt}
                        type="button"
                        onClick={() => sendText(prompt)}
                        className="w-full text-left px-3.5 py-2.5 rounded-xl bg-white border border-slate-200 hover:border-slate-400 text-xs font-medium text-slate-800 cursor-pointer"
                      >
                        {prompt}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {messages.map((m, idx) => {
                const isUser = m.role === "user";
                return (
                  <div
                    key={idx}
                    className={`flex flex-col ${isUser ? "items-end" : "items-start"}`}
                  >
                    <div
                      className={`max-w-[88%] px-3.5 py-2.5 rounded-2xl text-sm leading-relaxed whitespace-pre-wrap ${
                        isUser
                          ? isFarmer
                            ? "bg-[#1B5E20] text-white rounded-br-sm"
                            : "bg-[#0F4C81] text-white rounded-br-sm"
                          : "bg-white border border-slate-200 text-slate-900 rounded-bl-sm shadow-xs"
                      }`}
                    >
                      {m.content}
                    </div>
                    {!isUser && (
                      <div className="flex flex-wrap items-center gap-1.5 mt-1 px-1">
                        <button
                          type="button"
                          disabled={speakingIdx === idx}
                          onClick={() => handleSpeak(idx, m.content)}
                          className="text-[10px] font-semibold text-slate-600 hover:text-slate-900 inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white border border-slate-200 cursor-pointer"
                        >
                          {speakingIdx === idx ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Volume2 className="w-3 h-3" />
                          )}
                          Listen (Bulbul)
                        </button>
                        {(["en-IN", "hi-IN", "te-IN"] as const).map((tgt) => (
                          <button
                            key={tgt}
                            type="button"
                            disabled={translatingIdx === idx}
                            onClick={() => handleTranslate(idx, m.content, tgt)}
                            className="text-[10px] font-medium text-slate-500 hover:text-slate-800 px-1.5 py-0.5 rounded bg-white border border-slate-200 cursor-pointer"
                          >
                            {tgt === "en-IN" ? "EN" : tgt === "hi-IN" ? "हि" : "తె"}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}

              {(busy || transcribing) && (
                <div className="flex items-center gap-2 text-xs text-slate-600 px-1">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>{transcribing ? "Transcribing voice with Saaras v4…" : "Sarvam 105B is thinking…"}</span>
                </div>
              )}

              {errorMsg && (
                <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800">
                  {errorMsg}
                </div>
              )}

              <div ref={bottomRef} />
            </div>

            {/* Input Bar */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                sendText(draft);
              }}
              className="p-3 border-t border-slate-200 bg-white flex items-center gap-2"
            >
              <button
                type="button"
                onClick={toggleRecording}
                disabled={busy || transcribing}
                aria-label={recording ? "Stop voice recording" : "Record voice question"}
                className={`min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center cursor-pointer transition-colors ${
                  recording
                    ? "bg-red-600 text-white animate-pulse"
                    : "bg-slate-100 hover:bg-slate-200 text-slate-800"
                }`}
              >
                {recording ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
              </button>
              <input
                type="text"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder={
                  language === "te-IN"
                    ? "తెలుగులో అడగండి…"
                    : language === "hi-IN"
                      ? "हिंदी में पूछें…"
                      : "Ask in English, Hindi, or Telugu…"
                }
                className="flex-1 min-h-[44px] px-3.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-slate-600"
              />
              <button
                type="submit"
                disabled={!draft.trim() || busy}
                className={`min-h-[44px] min-w-[44px] rounded-xl text-white flex items-center justify-center cursor-pointer disabled:opacity-40 ${accentBg}`}
                aria-label="Send message"
              >
                <Send className="w-4 h-4" />
              </button>
            </form>
          </aside>
        </div>
      )}
    </>
  );
}
