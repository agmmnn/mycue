import React, { useEffect, useState } from 'react';
import { Check, Copy, Pause, Scale } from 'lucide-react';

export interface NegotiationCoachingCardProps {
  tacticalNote: string;
  exactScript: string;
  showSilenceTimer?: boolean;
  phase?: string;
  theirOffer?: number | null;
  yourTarget?: number | null;
  currency?: string;
  interfaceTheme?: string;
  isLightTheme?: boolean;
  onSilenceTimerEnd?: () => void;
}

const PHASE_LABELS: Record<string, string> = {
  idle: 'Listening',
  discovery: 'Discovery',
  anchor: 'Offer Anchored',
  counter: 'Counter Strategy',
  closing: 'Closing',
};

function formatAmount(amount: number | null | undefined, currency = 'USD'): string | null {
  if (typeof amount !== 'number' || !Number.isFinite(amount)) return null;
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency,
      maximumFractionDigits: 0,
    }).format(amount);
  } catch {
    return `${currency} ${amount.toLocaleString()}`;
  }
}

export const NegotiationCoachingCard: React.FC<NegotiationCoachingCardProps> = ({
  tacticalNote,
  exactScript,
  showSilenceTimer = false,
  phase = 'discovery',
  theirOffer,
  yourTarget,
  currency = 'USD',
  isLightTheme = false,
  onSilenceTimerEnd,
}) => {
  const [copied, setCopied] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState<number>(showSilenceTimer ? 5 : 0);
  const [timerStarted, setTimerStarted] = useState<boolean>(showSilenceTimer);

  useEffect(() => {
    if (!showSilenceTimer) {
      setSecondsLeft(0);
      setTimerStarted(false);
      return;
    }
    setSecondsLeft(5);
    setTimerStarted(true);
    const id = window.setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          window.clearInterval(id);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [showSilenceTimer]);

  useEffect(() => {
    if (timerStarted && secondsLeft === 0) {
      setTimerStarted(false);
      onSilenceTimerEnd?.();
    }
  }, [timerStarted, secondsLeft, onSilenceTimerEnd]);

  const handleCopy = () => {
    if (!exactScript) return;
    navigator.clipboard?.writeText(exactScript).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  const offerText = formatAmount(theirOffer, currency);
  const targetText = formatAmount(yourTarget, currency);

  return (
    <div
      className={`rounded-xl border p-3.5 text-xs ${
        isLightTheme
          ? 'border-amber-500/30 bg-amber-50/90 text-slate-900'
          : 'border-amber-400/25 bg-amber-500/10 text-white'
      }`}
    >
      {/* Header */}
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-semibold text-amber-400">
          <Scale className="h-3.5 w-3.5" />
          <span>Negotiation Coach</span>
          <span className="rounded-full bg-amber-400/15 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide">
            {PHASE_LABELS[phase] ?? phase}
          </span>
        </div>

        <div className="flex items-center gap-2 text-[11px] opacity-85">
          {offerText && <span>Offer: <strong>{offerText}</strong></span>}
          {targetText && <span>Target: <strong>{targetText}</strong></span>}
        </div>
      </div>

      {/* Tactical Note */}
      {tacticalNote && (
        <p className="mb-2.5 leading-relaxed opacity-90">{tacticalNote}</p>
      )}

      {/* Suggested Spoken Script */}
      {exactScript && (
        <div
          className={`rounded-lg border p-2.5 ${
            isLightTheme ? 'border-slate-200 bg-white/90' : 'border-white/10 bg-black/25'
          }`}
        >
          <div className="mb-1 flex items-center justify-between">
            <span className="text-[10px] font-semibold uppercase tracking-wider opacity-65">
              Say this
            </span>
            <button
              type="button"
              onClick={handleCopy}
              aria-label="Copy suggested script"
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] opacity-75 transition hover:opacity-100"
            >
              {copied ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
          <p className="leading-relaxed">“{exactScript}”</p>
        </div>
      )}

      {/* Silence Pause Cue */}
      {secondsLeft > 0 && (
        <div className="mt-2.5 flex items-center gap-1.5 text-[11px] font-medium text-amber-300">
          <Pause className="h-3 w-3" />
          <span>Pause and let them respond… ({secondsLeft}s)</span>
        </div>
      )}
    </div>
  );
};
