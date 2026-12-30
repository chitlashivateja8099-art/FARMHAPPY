import { useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  Languages,
  Loader2,
  Mic,
  MicOff,
  Send,
  Sparkles,
  Volume2,
  X,
} from "lucide-react";
import { submitInAppVoiceFeedback } from "../services/apiService";
import { synthesizeWithBulbul, transcribeWithSaaras } from "../services/sarvamService";
import type { FeedbackResponseRecord, OrderRecord, PreferredLanguage } from "../types";
import { makeSafeId } from "../utils/security";

interface VoiceFeedbackModalProps {
  order: OrderRecord | null;
  onClose: () => void;
  onFeedbackSaved: (feedback: FeedbackResponseRecord) => void;
}

const QUESTIONS: Record<PreferredLanguage, string[]> = {
  "en-IN": [
    "Did you receive your HappyFarm order in good condition?",
    "How fresh were the fruits, vegetables, or produce?",
    "How was the overall quality and packaging?",
    "How was your delivery experience and interaction with the farmer?",
    "Did you feel the price was fair for the quality?",
    "Would you order from HappyFarm again?",
    "Do you have any suggestions to help us improve?",
  ],
  "hi-IN": [
    "क्या आपको आपका HappyFarm ऑर्डर सही स्थिति में मिल गया?",
    "फल, सब्ज़ी या फसल कितनी ताज़ा थी?",
    "गुणवत्ता और पैकेजिंग कैसी लगी?",
    "डिलीवरी और किसान से आपका अनुभव कैसा रहा?",
    "क्या गुणवत्ता के हिसाब से कीमत सही लगी?",
    "क्या आप फिर से HappyFarm से ऑर्डर करना चाहेंगे?",
    "क्या आपके पास सुधार के लिए कोई सुझाव है?",
  ],
  "te-IN": [
    "మీ HappyFarm ఆర్డర్ మంచి స్థితిలో అందిందా?",
    "పండ్లు, కూరగాయలు లేదా పంట ఎంత తాజాగా ఉంది?",
    "నాణ్యత మరియు ప్యాకేజింగ్ ఎలా ఉంది?",
    "డెలివరీ మరియు రైతు సేవతో మీ అనుభవం ఎలా ఉంది?",
    "నాణ్యతకు తగినట్లు ధర న్యాయంగా అనిపించిందా?",
    "మీరు మళ్లీ HappyFarm నుండి ఆర్డర్ చేస్తారా?",
    "మా సేవలను మెరుగుపరచడానికి మీ సూచనలు ఏవైనా ఉన్నాయా?",
  ],
};

export function VoiceFeedbackModal({
  order,
  onClose,
  onFeedbackSaved,
}: VoiceFeedbackModalProps) {
  const [lang, setLang] = useState<PreferredLanguage>(order?.preferredLanguage || "en-IN");
  const [qIdx, setQIdx] = useState(0);
  const [transcript, setTranscript] = useState<Array<{ question: string; answer: string }>>([]);
  const [draft, setDraft] = useState("");
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [doneSummary, setDoneSummary] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [manualRating, setManualRating] = useState(85);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    if (!order) {
      if (recorderRef.current && recorderRef.current.state !== "inactive") {
        recorderRef.current.stop();
      }
      if (audioRef.current) audioRef.current.pause();
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
      setRecording(false);
      setSpeaking(false);
      return;
    }
    setLang(order.preferredLanguage || "en-IN");
    setQIdx(0);
    setTranscript([]);
    setDraft("");
    setDoneSummary(null);
    setErrorMsg(null);
  }, [order?.orderId, Boolean(order)]);

  useEffect(() => {
    return () => {
      if (recorderRef.current && recorderRef.current.state !== "inactive") {
        recorderRef.current.stop();
      }
      if (audioRef.current) audioRef.current.pause();
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  if (!order) return null;

  const qs = QUESTIONS[lang];
  const currentQuestion = qs[qIdx];
  const isFinished = qIdx >= qs.length;

  const speakText = async (text: string) => {
    setSpeaking(true);
    setErrorMsg(null);
    try {
      const { audioDataUrl } = await synthesizeWithBulbul({ text, languageCode: lang });
      if (audioRef.current) audioRef.current.pause();
      const audio = new Audio(audioDataUrl);
      audioRef.current = audio;
      audio.onended = () => setSpeaking(false);
      audio.onerror = () => setSpeaking(false);
      await audio.play();
    } catch {
      // Free browser Web Speech fallback when Sarvam TTS credits/key are unavailable
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        const utter = new SpeechSynthesisUtterance(text);
        utter.lang = lang;
        utter.onend = () => setSpeaking(false);
        utter.onerror = () => setSpeaking(false);
        window.speechSynthesis.cancel();
        window.speechSynthesis.speak(utter);
      } else {
        setSpeaking(false);
      }
    }
  };

  const commitAnswer = (answerText: string) => {
    const clean = answerText.trim();
    if (!clean || !currentQuestion) return;
    const next = [...transcript, { question: currentQuestion, answer: clean }];
    setTranscript(next);
    setDraft("");
    setQIdx((i) => i + 1);
    setErrorMsg(null);
  };

  const toggleMic = async () => {
    setErrorMsg(null);
    if (recording && recorderRef.current) {
      recorderRef.current.stop();
      setRecording(false);
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setErrorMsg("Microphone recording not supported here — you can type your answer below.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      chunksRef.current = [];
      rec.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      rec.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunksRef.current, { type: rec.mimeType || "audio/webm" });
        if (blob.size < 200) return;
        setTranscribing(true);
        try {
          const { transcript: text } = await transcribeWithSaaras({
            audioBlob: blob,
            languageCode: lang,
          });
          if (text) commitAnswer(text);
          else setErrorMsg("Could not hear speech clearly. Please try again or type below.");
        } catch (err) {
          setErrorMsg(
            err instanceof Error
              ? `${err.message} (You can also type your reply below — zero cost!)`
              : "Voice recognition unavailable. Please type your reply below."
          );
        } finally {
          setTranscribing(false);
        }
      };
      recorderRef.current = rec;
      rec.start();
      setRecording(true);
    } catch {
      setErrorMsg("Microphone permission denied. Type your answer below instead.");
    }
  };

  const handleSubmitSession = async () => {
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await submitInAppVoiceFeedback({
        orderId: order.orderId,
        buyerUid: order.buyerUid,
        buyerName: order.buyerName,
        farmerId: order.farmerId,
        farmerUid: order.farmerUid,
        farmerName: order.farmerName,
        cropName: order.cropName,
        language: lang,
        transcript,
        manualRating,
      });
      if (!res.ok || !res.summary) {
        setErrorMsg(res.error || "Could not save feedback session.");
        return;
      }
      const record: FeedbackResponseRecord = {
        id: makeSafeId("fb"),
        orderId: order.orderId,
        farmerId: order.farmerId,
        farmerUid: order.farmerUid,
        buyerUid: order.buyerUid,
        cropName: order.cropName,
        source: "voice_call",
        receivedSuccessfully: res.summary.receivedSuccessfully,
        qualitySatisfied: res.summary.qualitySatisfied,
        wasFresh: res.summary.wasFresh,
        priceReasonable: res.summary.priceReasonable,
        farmerExperience: res.summary.farmerExperience,
        wouldPurchaseAgain: res.summary.wouldPurchaseAgain,
        suggestions: res.summary.suggestions,
        satisfactionScore: res.summary.satisfactionScore || manualRating,
        aiSummary: res.summary.aiSummary,
        createdAt: new Date().toISOString(),
      };
      onFeedbackSaved(record);
      setDoneSummary(res.summary.aiSummary);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0C2D48]/60 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="HappyFarm In-App AI Voice Feedback"
    >
      <div className="fixed inset-0" onClick={onClose} aria-hidden="true" />
      <div className="relative w-full max-w-lg bg-white rounded-2xl border border-[#BAE6FD] shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">
        <div className="px-5 py-4 bg-gradient-to-r from-[#0F4C81] to-[#0284C7] text-white flex items-center justify-between">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-sky-100 flex items-center gap-1">
              <Sparkles className="w-3 h-3" /> Free In-App AI Voice Feedback
            </p>
            <h2 className="font-display text-lg font-semibold">
              {order.cropName} · {order.farmerName}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[38px] min-w-[38px] rounded-lg bg-white/15 hover:bg-white/25 flex items-center justify-center cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Language bar */}
        {!doneSummary && (
          <div className="px-5 py-2.5 bg-[#F0F9FF] border-b border-[#BAE6FD] flex items-center justify-between text-xs">
            <span className="font-semibold text-[#0F4C81] inline-flex items-center gap-1">
              <Languages className="w-3.5 h-3.5" /> Language
            </span>
            <div className="flex gap-1">
              {(
                [
                  ["en-IN", "English"],
                  ["hi-IN", "हिंदी"],
                  ["te-IN", "తెలుగు"],
                ] as Array<[PreferredLanguage, string]>
              ).map(([code, label]) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => {
                    if (code === lang) return;
                    setLang(code);
                    if (transcript.length > 0 && qIdx < qs.length) {
                      setErrorMsg("Language switched for remaining questions.");
                    }
                  }}
                  className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                    lang === code ? "bg-[#0F4C81] text-white" : "bg-white border border-[#BAE6FD] text-[#0F4C81]"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="p-5 overflow-y-auto space-y-4">
          {doneSummary ? (
            <div className="text-center space-y-3 py-4">
              <CheckCircle2 className="w-12 h-12 text-[#1B5E20] mx-auto" />
              <h3 className="font-display text-xl font-semibold text-[#0C2D48]">
                Thank you for your feedback!
              </h3>
              <p className="text-xs text-[#335C7A] bg-[#F0F9FF] border border-[#BAE6FD] rounded-xl p-3 text-left leading-relaxed">
                {doneSummary}
              </p>
              <button
                type="button"
                onClick={onClose}
                className="px-6 min-h-[44px] rounded-xl bg-[#0F4C81] text-white text-sm font-semibold cursor-pointer"
              >
                Done
              </button>
            </div>
          ) : (
            <>
              {/* Previous Q&A Transcript */}
              {transcript.length > 0 && (
                <div className="space-y-2 max-h-40 overflow-y-auto pr-1">
                  {transcript.map((t, i) => (
                    <div key={i} className="text-xs bg-slate-50 border border-slate-200 rounded-xl p-2.5 space-y-0.5">
                      <p className="font-semibold text-[#0F4C81]">Q{i + 1}: {t.question}</p>
                      <p className="text-slate-800">{t.answer}</p>
                    </div>
                  ))}
                </div>
              )}

              {!isFinished ? (
                <div className="space-y-3">
                  <div className="p-4 rounded-2xl bg-[#E0F2FE]/60 border border-[#0284C7]/30 space-y-2">
                    <div className="flex items-center justify-between text-[11px] font-bold text-[#0F4C81]">
                      <span>Question {qIdx + 1} of {qs.length}</span>
                      <button
                        type="button"
                        disabled={speaking}
                        onClick={() => speakText(currentQuestion)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white border border-[#BAE6FD] cursor-pointer"
                      >
                        <Volume2 className="w-3 h-3" />
                        {speaking ? "Speaking…" : "Read Aloud"}
                      </button>
                    </div>
                    <p className="text-sm font-semibold text-[#0C2D48]">{currentQuestion}</p>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={toggleMic}
                      disabled={transcribing}
                      className={`min-h-[46px] min-w-[46px] rounded-xl flex items-center justify-center cursor-pointer ${
                        recording ? "bg-red-600 text-white animate-pulse" : "bg-[#E0F2FE] text-[#0F4C81]"
                      }`}
                      aria-label={recording ? "Stop recording" : "Speak answer"}
                    >
                      {recording ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
                    </button>
                    <input
                      type="text"
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && draft.trim()) {
                          e.preventDefault();
                          commitAnswer(draft);
                        }
                      }}
                      placeholder="Speak with mic or type your answer…"
                      className="flex-1 min-h-[46px] px-3.5 rounded-xl border border-[#BAE6FD] text-sm focus:outline-none focus:border-[#0284C7]"
                    />
                    <button
                      type="button"
                      disabled={!draft.trim()}
                      onClick={() => commitAnswer(draft)}
                      className="min-h-[46px] min-w-[46px] rounded-xl bg-[#0F4C81] text-white flex items-center justify-center disabled:opacity-40 cursor-pointer"
                    >
                      <Send className="w-4 h-4" />
                    </button>
                  </div>

                  {transcribing && (
                    <p className="text-xs text-[#0284C7] inline-flex items-center gap-1.5">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" /> Transcribing with Saaras v4…
                    </p>
                  )}
                </div>
              ) : (
                <div className="space-y-4 bg-[#EBF5EC] border border-[#1B5E20]/25 rounded-2xl p-4">
                  <p className="text-sm font-semibold text-[#1B5E20]">
                    All 7 questions answered! Give a quick overall rating (optional):
                  </p>
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs font-bold text-[#17261A]">
                      <span>Overall Satisfaction</span>
                      <span className="tabular-nums">{manualRating}/100</span>
                    </div>
                    <input
                      type="range"
                      min={20}
                      max={100}
                      value={manualRating}
                      onChange={(e) => setManualRating(Number(e.target.value))}
                      className="w-full accent-[#1B5E20]"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={handleSubmitSession}
                    className="w-full min-h-[46px] rounded-xl bg-[#1B5E20] hover:bg-[#144A18] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                    {submitting ? "Summarizing & Saving…" : "Save Voice Feedback"}
                  </button>
                </div>
              )}

              {errorMsg && (
                <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl p-2.5">
                  {errorMsg}
                </p>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
