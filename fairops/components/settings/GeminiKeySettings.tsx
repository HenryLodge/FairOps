'use client';

import { useState } from 'react';
import { GEMINI_KEY_HEADER, isPlausibleGeminiKey } from '@/lib/geminiKeyShared';
import { useGeminiKey } from '@/lib/useGeminiKey';

export default function GeminiKeySettings() {
  const { apiKey, saveKey, removeKey, isLoading } = useGeminiKey();
  const [draft, setDraft] = useState('');
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const key = draft.trim();
    setError(null);
    if (!isPlausibleGeminiKey(key)) {
      setError('That does not look like a Gemini API key.');
      return;
    }
    setChecking(true);
    try {
      const res = await fetch('/api/copilot/check-key', {
        method: 'POST',
        headers: { [GEMINI_KEY_HEADER]: key },
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        setError(body.error ?? 'Could not check the key. Please try again.');
        return;
      }
      if (!saveKey(key)) {
        setError('Your browser blocked saving the key. Check its privacy settings.');
        return;
      }
      setDraft('');
    } catch {
      setError('Could not check the key. Please try again.');
    } finally {
      setChecking(false);
    }
  };

  return (
    <section
      id="gemini-key"
      className="rounded-lg border p-5 border-zinc-700 bg-(--color-surface)"
    >
      <h2 className="mb-3 text-base font-semibold text-zinc-100">
        Gemini API key
      </h2>

      {isLoading ? (
        <p className="text-sm text-zinc-400">Loading…</p>
      ) : apiKey ? (
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm text-zinc-100">
            Connected, ending in <code>{apiKey.slice(-4)}</code>
          </p>
          <button type="button" onClick={removeKey} className="button logout shrink-0 text-zinc-300!">
            Remove key
          </button>
        </div>
      ) : (
        <form onSubmit={handleSave} className="flex flex-col gap-3">
          <label htmlFor="gemini-key-input" className="text-sm text-zinc-100">
            Connect your key to generate layouts and use the Event Assistant
          </label>
          <input
            id="gemini-key-input"
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Paste your Gemini API key"
            className="w-full rounded-lg border px-3 py-2 text-sm border-zinc-600 bg-zinc-800 text-zinc-100"
          />
          <button
            type="submit"
            disabled={checking || !draft.trim()}
            className="button login self-start disabled:cursor-not-allowed disabled:opacity-50"
          >
            {checking ? 'Checking…' : 'Connect key'}
          </button>
        </form>
      )}

      {error && (
        <p role="alert" className="mt-3 text-sm text-red-400">
          {error}
        </p>
      )}

      <p className="mt-3 text-sm text-zinc-400">
        Get a key from{' '}
        <a
          href="https://aistudio.google.com/apikey"
          target="_blank"
          rel="noopener noreferrer"
          className="text-amber-400 underline"
        >
          Google AI Studio
        </a>
        . Google bills you for what you use, and layout images need billing turned on. The key is
        saved only in this browser. It passes through our server with each AI request and is never
        stored there. Remove it when using a shared computer.
      </p>
    </section>
  );
}
