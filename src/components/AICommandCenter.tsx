"use client";

import { useState } from "react";
import type { FormEvent } from "react";

type Message = {
  id: string;
  role: "user" | "assistant";
  content: string;
};

const suggestedPrompts = [
  "Summarize my business priorities",
  "Which inventory items need attention?",
  "Find my notes about cedar elm",
  "Help me prepare a product estimate",
];

function generatePreviewResponse(prompt: string): string {
  const normalized = prompt.toLowerCase();

  if (
    /\b(inventory|stock|material|materials|lumber|slab|hardware|supplier)\b/.test(
      normalized
    )
  ) {
    return (
      "Here's how a connected Opossum assistant could approach this:\n\n" +
      "1. Review current inventory quantities and reorder levels.\n" +
      "2. Compare available materials with upcoming project needs.\n" +
      "3. Highlight shortages and prepare a proposed action list.\n\n" +
      "PREVIEW LIMITATION: Inventory records aren't connected to this prototype. " +
      "I haven't retrieved your actual stock data."
    );
  }

  if (
    /\b(project|projects|task|tasks|priority|priorities|business|overview)\b/.test(
      normalized
    )
  ) {
    return (
      "Here's how a connected Opossum assistant could help:\n\n" +
      "1. Review active projects and outstanding tasks.\n" +
      "2. Identify approaching deadlines and potential blockers.\n" +
      "3. Organize findings into a prioritized action list.\n\n" +
      "PREVIEW LIMITATION: Your saved Projects records aren't connected, " +
      "so this isn't a live business report."
    );
  }

  if (
    /\b(knowledge|notes|note|cedar elm|research|remember|information)\b/.test(
      normalized
    )
  ) {
    return (
      "Here's how a connected Opossum assistant could handle this:\n\n" +
      "1. Search your Knowledge records for relevant information.\n" +
      "2. Summarize matching notes and identify related projects.\n" +
      "3. Show the source records so you can verify the answer.\n\n" +
      "PREVIEW LIMITATION: Your Knowledge Library isn't connected, " +
      "so I haven't searched your saved notes."
    );
  }

  if (
    /\b(estimate|estimates|cost|costs|price|pricing|quote|purchase)\b/.test(
      normalized
    )
  ) {
    return (
      "Here's how an estimate workflow could operate:\n\n" +
      "1. Gather project specifications and required quantities.\n" +
      "2. Retrieve approved material costs and labor assumptions.\n" +
      "3. Prepare a draft estimate with transparent calculations.\n" +
      "4. Request your approval before saving or sending anything.\n\n" +
      "PREVIEW LIMITATION: This is an example workflow, not a live estimate. " +
      "No current costs or project specifications were retrieved."
    );
  }

  return (
    "Welcome to the Opossum AI preview.\n\n" +
    "In the connected version, you could ask questions, retrieve information " +
    "from authorized modules, compare records, and prepare recommendations.\n\n" +
    "The AI model isn't connected yet. This response is a demonstration, " +
    "not a live analysis of your business data."
  );
}

export default function AICommandCenter() {
  const [messages, setMessages] = useState<Message[]>([
    {
      id: "welcome",
      role: "assistant",
      content:
        "Welcome to your Opossum AI preview.\n\n" +
        "Imagine having one place to ask questions about your business, " +
        "explore information across modules, and prepare actions for your approval.\n\n" +
        "Choose a suggested prompt or type a question below to explore the interface.",
    },
  ]);

  const [draft, setDraft] = useState("");

  function sendPrompt(value: string) {
    const text = value.trim();

    if (!text) {
      return;
    }

    const userMessage: Message = {
      id: crypto.randomUUID(),
      role: "user",
      content: text,
    };

    const assistantMessage: Message = {
      id: crypto.randomUUID(),
      role: "assistant",
      content: generatePreviewResponse(text),
    };

    setMessages((current) => [
      ...current,
      userMessage,
      assistantMessage,
    ]);

    setDraft("");
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    sendPrompt(draft);
  }

  return (
    <section id="assistant" className="mb-12">
      <div className="overflow-hidden rounded-3xl bg-[#30392e] text-[#f5f4ef]">
        <header className="flex flex-wrap items-start justify-between gap-5 border-b border-white/10 p-6 sm:p-8">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.24em] text-[#b7c4a5]">
              Intelligence interface
            </p>

            <h2 className="mt-3 text-3xl font-semibold tracking-tight">
              AI Command Center
            </h2>

            <p className="mt-3 max-w-2xl text-sm leading-6 text-[#d0d4c9]">
              A conversational workspace for exploring information,
              coordinating business operations, and preparing actions
              for your approval.
            </p>
          </div>

          <span className="inline-flex items-center gap-2 rounded-full border border-[#c6d3b3]/30 bg-[#c6d3b3]/10 px-3 py-2 text-xs font-medium text-[#d6e1c8]">
            <span className="h-2 w-2 rounded-full bg-[#c6d3b3]" />
            Interactive preview
          </span>
        </header>

        <div className="grid gap-6 p-5 sm:p-8 xl:grid-cols-[minmax(0,1.7fr)_minmax(260px,0.8fr)]">
          <div className="min-w-0">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">Conversation</h3>
              <span className="text-xs text-[#b9c0af]">
                Simulated responses
              </span>
            </div>

            <div
              aria-live="polite"
              aria-label="Conversation messages"
              className="flex max-h-[430px] min-h-[300px] flex-col gap-4 overflow-y-auto rounded-2xl border border-white/10 bg-black/10 p-4 sm:p-5"
            >
              {messages.map((message) => (
                <div
                  key={message.id}
                  className={`flex ${
                    message.role === "user"
                      ? "justify-end"
                      : "justify-start"
                  }`}
                >
                  <div
                    className={`max-w-[95%] rounded-2xl px-4 py-3 sm:max-w-[88%] ${
                      message.role === "user"
                        ? "bg-[#dfe4d5] text-[#30392e]"
                        : "border border-white/10 bg-white/[0.06] text-[#f5f4ef]"
                    }`}
                  >
                    <p className="mb-2 text-[10px] font-semibold uppercase tracking-[0.18em]">
                      {message.role === "user"
                        ? "You"
                        : "Opossum preview"}
                    </p>

                    <p className="whitespace-pre-wrap text-sm leading-6">
                      {message.content}
                    </p>
                  </div>
                </div>
              ))}
            </div>

            <form onSubmit={handleSubmit} className="mt-4">
              <label
                htmlFor="ai-prompt"
                className="mb-2 block text-sm font-medium text-[#e3e6dc]"
              >
                What would you like to explore?
              </label>

              <textarea
                id="ai-prompt"
                rows={3}
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                placeholder="Ask about projects, inventory, knowledge, or your business..."
                className="w-full resize-y rounded-2xl border border-white/15 bg-white/[0.07] px-4 py-3 text-sm text-white outline-none transition placeholder:text-[#a8b0a0] focus:border-[#b7c4a5] focus:ring-2 focus:ring-[#b7c4a5]/20"
              />

              <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
<p className="max-w-md text-xs leading-5 text-[#b9c0af]">
  Preview only. Messages stay in this page&apos;s current
  session and aren&apos;t sent to an AI service.
</p>

                <button
                  type="submit"
                  disabled={!draft.trim()}
                  className="rounded-xl bg-[#cbd6bb] px-5 py-2.5 text-sm font-semibold text-[#30392e] transition hover:bg-[#dce5d1] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Send prompt
                </button>
              </div>
            </form>
          </div>

          <aside className="space-y-6">
            <section>
              <h3 className="text-sm font-semibold">Try a prompt</h3>

              <p className="mt-1 text-xs leading-5 text-[#b9c0af]">
                Choose a scenario to explore the interface.
              </p>

              <div className="mt-3 space-y-2">
                {suggestedPrompts.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => sendPrompt(prompt)}
                    className="group flex w-full items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/[0.04] px-3 py-3 text-left text-sm text-[#e7e9e1] transition hover:border-[#b7c4a5]/50 hover:bg-white/[0.08]"
                  >
                    <span>{prompt}</span>

                    <span className="text-[#b7c4a5] transition group-hover:translate-x-0.5">
                      ↗
                    </span>
                  </button>
                ))}
              </div>
            </section>

            <section className="rounded-2xl border border-white/10 bg-white/[0.04] p-4">
              <h3 className="text-sm font-semibold">Module context</h3>

              <p className="mt-1 text-xs leading-5 text-[#b9c0af]">
                These modules could provide authorized context to a future
                assistant. None is connected to this preview.
              </p>

              <div className="mt-4 space-y-3">
                {[
                  ["Projects", "Work and tasks"],
                  ["Knowledge", "Notes and reference material"],
                  ["Inventory", "Stock and materials"],
                ].map(([name, description]) => (
                  <div
                    key={name}
                    className="flex items-center justify-between gap-3"
                  >
                    <div>
                      <p className="text-sm font-medium">{name}</p>
                      <p className="mt-0.5 text-xs text-[#b9c0af]">
                        {description}
                      </p>
                    </div>

                    <span className="whitespace-nowrap rounded-full border border-white/10 px-2 py-1 text-[10px] text-[#c5cbbb]">
                      Not connected
                    </span>
                  </div>
                ))}
              </div>
            </section>

            <section className="rounded-2xl border border-[#b7c4a5]/20 bg-[#b7c4a5]/[0.07] p-4">
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#cbd6bb]">
                Design principle
              </p>

              <p className="mt-2 text-sm leading-6 text-[#e0e4d8]">
                AI prepares recommendations. You remain in control of
                business decisions and actions.
              </p>
            </section>
          </aside>
        </div>

        <footer className="border-t border-white/10 px-6 py-4 sm:px-8">
          <p className="text-xs leading-5 text-[#b9c0af]">
            Prototype status: no live AI model, connected business records,
            external requests, or automated business actions.
          </p>
        </footer>
      </div>
    </section>
  );
}