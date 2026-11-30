// Seeds 4 past sessions labelled "Demo data" so pattern memory has history to
// show. Word timings are synthetic (no audio); metrics, delivery feedback and
// tags are computed by the same code that analyses real answers.
//
//   npm run seed                      (uses .env.local)
//   DOTENV_PATH=.env.production npm run seed
//
// Re-running replaces the previous demo sessions.

import { config } from "dotenv";

config({ path: process.env.DOTENV_PATH ?? ".env.local", quiet: true });

type Content = { tag: string; dimension: "relevance" | "structure" | "specificity" | "impact" | "conciseness"; quote: string; why: string; fix: string; kind?: "issue" | "strength"; severity?: "high" | "medium" | "low" };
type SeedAnswer = { intent: "tmay" | "why_leaving" | "career_gap" | "expected_ctc" | "dreaded" | "role_specific" | "behavioural"; q: string; text: string; interrupted?: boolean; content?: Content[] };

const DAY = 24 * 3600 * 1000;

const MOCKS: { daysAgo: number; role: string; company: string; round: "hr" | "hiring_manager" | "behavioural"; answers: SeedAnswer[] }[] = [
  {
    daysAgo: 28,
    role: "Data Analyst",
    company: "an e-commerce company",
    round: "hr",
    answers: [
      {
        intent: "tmay",
        q: "Let's start. Tell me about yourself.",
        interrupted: true,
        text: "So basically, um, I did my B.Com from Pune and then I joined a BPO for one year, and after that, um, I moved to analytics, and actually there I learned Excel, then SQL, then a bit of Python, and, like, we did many reports for different teams, basically daily and weekly reports, and then I also handled some, um, ad hoc requests, and you know, it was a good learning experience and, um, then I joined my current company where I basically do reporting and dashboards for the operations team and",
        content: [
          {
            tag: "unstructured",
            dimension: "structure",
            quote: "I did my B.Com from Pune and then I joined a BPO",
            why: "Starting from your degree makes the interviewer wait for the part they care about: what you do now and why you fit this role.",
            fix: "Use present, past, future: one line on your current role, one proof point with a number, one line on why this job.",
          },
        ],
      },
      {
        intent: "why_leaving",
        q: "Why are you looking to leave your current company?",
        text: "Honestly my manager is not very supportive and there is too much politics, so I just want to get out.",
        content: [
          {
            tag: "negative_about_employer",
            dimension: "relevance",
            quote: "my manager is not very supportive and there is too much politics",
            why: "Criticising a current manager makes interviewers wonder how you'll talk about them later, even when the complaint is fair.",
            fix: "Talk about what you're moving towards: “I want to own analyses end to end, and this role offers that.”",
          },
        ],
      },
      {
        intent: "role_specific",
        q: "Tell me about a dashboard or analysis you're proud of.",
        text: "I just helped with the sales dashboard, it was only a small part, I was just supporting the team with some data pulls.",
      },
      {
        intent: "behavioural",
        q: "Tell me about a time you handled a tight deadline.",
        text: "We had a deadline issue once and we managed it as a team and we delivered on time, so it was fine.",
        content: [
          {
            tag: "vague_answer",
            dimension: "specificity",
            quote: "we managed it as a team and we delivered on time",
            why: "Without the situation, your specific action and the result, the interviewer can't judge what you did.",
            fix: "Use STAR in four sentences: the deadline, what you personally did, and the outcome with a number.",
          },
        ],
      },
      {
        intent: "expected_ctc",
        q: "What is your expected CTC?",
        text: "I am flexible, as per company standards, whatever you feel is right.",
      },
    ],
  },
  {
    daysAgo: 21,
    role: "Product Analyst",
    company: "a fintech",
    round: "hiring_manager",
    answers: [
      {
        intent: "tmay",
        q: "Tell me about yourself.",
        text: "I'm a data analyst with three years in edtech. Last year I rebuilt our churn reporting in SQL and Tableau, which cut weekly reporting time from six hours to one. I want to move closer to product decisions, which is why this role caught my eye.",
        content: [
          {
            tag: "strength",
            kind: "strength",
            dimension: "impact",
            quote: "cut weekly reporting time from six hours to one",
            why: "A concrete before-and-after number makes your impact easy to remember and repeat to others.",
            fix: "Keep opening with one measurable result like this.",
            severity: "low",
          },
        ],
      },
      {
        intent: "why_leaving",
        q: "Why are you looking to leave your current company?",
        text: "I want to grow into product analytics, [pause 6] and, um, my current role is mostly reporting.",
      },
      {
        intent: "role_specific",
        q: "Tell me about one analysis that changed a decision.",
        text: "We built a funnel analysis and we found the drop-off, and then we fixed the onboarding flow and we shared it with leadership.",
        content: [
          {
            tag: "no_measurable_impact",
            dimension: "impact",
            quote: "we fixed the onboarding flow and we shared it with leadership",
            why: "The interviewer hears the activity but not the result. Without a number they can't tell if it mattered.",
            fix: "Add the outcome: what moved, by how much, and over what time. “Activation went from 31% to 38% in six weeks.”",
          },
        ],
      },
      {
        intent: "behavioural",
        q: "How would you handle a stakeholder who disagrees with your numbers?",
        text: "Sorry, I am not sure, maybe I would probably talk to my manager first and see what they say.",
      },
      {
        intent: "expected_ctc",
        q: "What is your expected CTC?",
        text: "Um, I have not really thought about it, I am okay with whatever is the standard for this role.",
      },
    ],
  },
  {
    daysAgo: 7,
    role: "Product Analyst",
    company: "a fintech",
    round: "behavioural",
    answers: [
      {
        intent: "tmay",
        q: "Walk me through your background.",
        interrupted: true,
        text: "Okay so, um, I started in a BPO, then I moved to an edtech startup as an analyst, and there I basically worked on everything, reporting, dashboards, some experiments, and, um, also I mentored two interns, and we also did a migration from Excel to Tableau, which was a big project, and then, um, I also started learning product analytics on the side through some courses, and, like, I really enjoyed the experimentation part, and so",
      },
      {
        intent: "why_leaving",
        q: "Why do you want to leave your current role?",
        text: "I want to work closer to product decisions. In my current role I build the reports, but I rarely see what decision they lead to. This role sits with the product team, which is what I'm looking for.",
      },
      {
        intent: "behavioural",
        q: "Tell me about a time you made a mistake at work.",
        text: "There was a time [pause 5] when, um, our churn report had a wrong filter for two weeks. I found it, told my manager the same day, fixed the query and added a check so it can't happen again.",
      },
      {
        intent: "role_specific",
        q: "What's an analysis you're proud of?",
        text: "I rebuilt our churn reporting myself. It cut reporting time from six hours to one, and the sales team now uses it every Monday.",
        content: [
          {
            tag: "strength",
            kind: "strength",
            dimension: "specificity",
            quote: "I rebuilt our churn reporting myself",
            why: "Saying “I” and naming the work makes your own contribution clear.",
            fix: "Keep using “I” for your part and “we” only for the team's part.",
            severity: "low",
          },
        ],
      },
      {
        intent: "expected_ctc",
        q: "What is your expected CTC?",
        text: "Currently I am at 9 LPA, and I am looking for 12 to 14 LPA, depending on the role and the benefits.",
      },
    ],
  },
];

const DEBRIEF = {
  daysAgo: 14,
  role: "Operations Analyst",
  company: "a logistics startup",
  narration:
    "It was the HR round at a logistics startup. They asked me to introduce myself and I think I went on for too long about my college. Then she asked what my expected CTC is, and I said I am open to anything as per company norms, and she just moved on quickly. Then they asked why I want to leave and I said I just want a change.",
  summary:
    "The conversation likely went fine on background, but the salary answer may have left them without a number to work with, and the introduction probably ran long.",
  failurePoints: [
    {
      title: "The salary answer had no number",
      tag: "salary_no_number",
      quote: "I said I am open to anything as per company norms",
      why: "Without a figure, HR likely couldn't check your expectation against the budget, which may be why she moved on quickly. It also leaves the anchor to them.",
      fix: "Give a range based on your current CTC and market data, e.g. “I'm at 7 LPA and looking for 9 to 10.”",
    },
    {
      title: "The introduction may have run long",
      tag: "rambling_intro",
      quote: "I think I went on for too long about my college",
      why: "A long college-first introduction may have used up time before you reached your current work, which is what HR rounds usually screen on.",
      fix: "Keep it to about 60 seconds: current role, one result with a number, why this job.",
    },
  ],
  fixes: [
    { title: "Anchor salary with a range", action: "Prepare a range from your current CTC and two market data points, and say it in one sentence.", exercise: "Say your range out loud five times today until it feels normal." },
    { title: "A 60-second introduction", action: "Lead with your current role and one result with a number; skip college unless asked.", exercise: "Record your intro and cut it until it fits in 60 seconds." },
    { title: "A forward-looking reason to leave", action: "Explain what you're moving towards rather than “just a change”.", exercise: "Write one sentence that links your next step to this company's work." },
  ],
  questions: [
    { text: "Tell me about yourself.", intent: "tmay", wentBadly: true },
    { text: "What is your expected CTC?", intent: "expected_ctc", wentBadly: true },
    { text: "Why do you want to leave your current job?", intent: "why_leaving", wentBadly: true },
  ] as const,
};

async function main() {
  const { eq } = await import("drizzle-orm");
  const { db } = await import("../lib/db/client");
  const { sessions, questions, attempts, feedbackItems } = await import("../lib/db/schema");
  const { synthWords } = await import("../lib/analysis/synth");
  const { computeMetrics } = await import("../lib/analysis/metrics");
  const { deliveryItems } = await import("../lib/analysis/deliveryItems");
  const { alignQuote } = await import("../lib/analysis/align");
  const { violatesFeedbackPolicy } = await import("../lib/analysis/guards");
  const { DEFAULT_CONFIG } = await import("../lib/types");

  const removed = await db.delete(sessions).where(eq(sessions.isDemo, true)).returning({ id: sessions.id });
  console.log(`removed ${removed.length} old demo sessions`);

  const align = (quote: string, words: ReturnType<typeof synthWords>) => {
    const hit = alignQuote(quote, words);
    if (!hit) throw new Error(`seed quote not found: ${quote}`);
    return hit;
  };

  for (const m of MOCKS) {
    const at = new Date(Date.now() - m.daysAgo * DAY);
    const [s] = await db
      .insert(sessions)
      .values({
        kind: "mock",
        status: "complete",
        isDemo: true,
        config: { ...DEFAULT_CONFIG, role: m.role, company: m.company, round: m.round, interviewDate: at.toISOString().slice(0, 10) },
        createdAt: at,
        completedAt: new Date(at.getTime() + 20 * 60 * 1000),
      })
      .returning();
    for (const [i, a] of m.answers.entries()) {
      const words = synthWords(a.text);
      const durationMs = words[words.length - 1].endMs + 500;
      const metrics = computeMetrics(words, { pauseThresholdMs: 3000, durationMs, fillersPreserved: true });
      const [q] = await db.insert(questions).values({ sessionId: s.id, position: i + 1, kind: "main", intent: a.intent, text: a.q, createdAt: at }).returning();
      const [att] = await db
        .insert(attempts)
        .values({
          questionId: q.id,
          sessionId: s.id,
          attemptNo: 1,
          durationMs,
          words,
          transcript: words.map((w) => w.text).join(" "),
          metrics,
          sttProvider: "demo",
          fillersPreserved: true,
          interrupted: Boolean(a.interrupted),
          status: "analyzed",
          analysis: { contentStatus: "ok", seeded: true },
          createdAt: at,
        })
        .returning();
      const delivery = deliveryItems(words, metrics, { intent: a.intent, answerLimitS: 90, interrupted: Boolean(a.interrupted) }).filter((x) => !violatesFeedbackPolicy(x.why, x.fix));
      const content = (a.content ?? []).map((c) => {
        const hit = align(c.quote, words);
        return {
          source: "content" as const,
          kind: c.kind ?? ("issue" as const),
          dimension: c.dimension,
          tag: c.tag,
          severity: c.severity ?? ("medium" as const),
          quote: hit.text,
          startMs: hit.startMs,
          endMs: hit.endMs,
          why: c.why,
          fix: c.fix,
        };
      });
      const items = [...delivery, ...content.filter((c) => !delivery.some((d) => d.tag === c.tag))];
      if (items.length) await db.insert(feedbackItems).values(items.map((it) => ({ ...it, attemptId: att.id, sessionId: s.id, createdAt: at })));
      console.log(`  ${m.daysAgo}d ago · ${a.intent}: ${items.map((x) => x.tag).join(", ") || "(no items)"}`);
    }
  }

  // A spoken debrief of a real interview, two weeks ago.
  {
    const at = new Date(Date.now() - DEBRIEF.daysAgo * DAY);
    const [s] = await db
      .insert(sessions)
      .values({
        kind: "debrief",
        status: "complete",
        isDemo: true,
        config: { ...DEFAULT_CONFIG, role: DEBRIEF.role, company: DEBRIEF.company, round: "hr", debriefMode: "speak" },
        createdAt: at,
        completedAt: at,
      })
      .returning();
    const [anchor] = await db
      .insert(questions)
      .values({ sessionId: s.id, position: 0, kind: "debrief", text: "How did the interview go? Walk me through it.", createdAt: at })
      .returning();
    const words = synthWords(DEBRIEF.narration);
    const durationMs = words[words.length - 1].endMs + 500;
    const [att] = await db
      .insert(attempts)
      .values({
        questionId: anchor.id,
        sessionId: s.id,
        attemptNo: 1,
        durationMs,
        words,
        transcript: DEBRIEF.narration,
        metrics: computeMetrics(words, { pauseThresholdMs: 3000, durationMs }),
        sttProvider: "demo",
        fillersPreserved: true,
        status: "analyzed",
        createdAt: at,
      })
      .returning();
    const failurePoints: { itemId: string; title: string }[] = [];
    for (const fp of DEBRIEF.failurePoints) {
      const hit = align(fp.quote, words);
      const [row] = await db
        .insert(feedbackItems)
        .values({
          attemptId: att.id,
          sessionId: s.id,
          source: "debrief",
          kind: "issue",
          dimension: "debrief",
          tag: fp.tag,
          severity: "high",
          quote: hit.text,
          startMs: hit.startMs,
          endMs: hit.endMs,
          speaker: "narration",
          why: fp.why,
          fix: fp.fix,
          createdAt: at,
        })
        .returning({ id: feedbackItems.id });
      failurePoints.push({ itemId: row.id, title: fp.title });
    }
    const qs = [];
    for (const [i, q] of DEBRIEF.questions.entries()) {
      const [row] = await db
        .insert(questions)
        .values({ sessionId: s.id, position: i + 1, kind: "debrief", intent: q.intent, text: q.text, reason: q.wentBadly ? "went_badly" : null, createdAt: at })
        .returning();
      qs.push({ questionId: row.id, text: q.text, intent: q.intent, wentBadly: q.wentBadly, hasBefore: false });
    }
    await db
      .update(sessions)
      .set({ result: { status: "complete", files: [], summary: DEBRIEF.summary, failurePoints, fixes: DEBRIEF.fixes, questions: qs, interviewerSilences: [], assumedInterviewer: null } })
      .where(eq(sessions.id, s.id));
    console.log(`  ${DEBRIEF.daysAgo}d ago · debrief: ${DEBRIEF.failurePoints.map((f) => f.tag).join(", ")}`);
  }

  console.log("seeded 4 demo sessions");
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
