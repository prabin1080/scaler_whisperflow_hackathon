// Home. Round 2 main path: the real-interview debrief (tier: Must-have; see
// docs/STATUS.md for each feature's status). The mock interview and pattern
// memory are tier Roadmap, shown only as previews.
import Link from "next/link";
import { DemoBadge, Shell } from "@/components/ui";
import { DEMO_LIVE_SESSION_ID } from "@/lib/config";

const roadmap = [
  { href: "/practise/new", title: "Mock interview", desc: "Practise an HR or hiring-manager round out loud with an AI interviewer.", icon: "🎙️" },
  { href: "/progress", title: "Progress", desc: "The habits that keep showing up across your sessions.", icon: "📈" },
];

export default function Home() {
  return (
    <Shell>
      <h1 className="text-[1.8rem] font-bold leading-tight">Interview coming up, or just done? Rewind shows you where it slips.</h1>
      <p className="mt-2 text-lg text-muted">
        Talk it through in about two minutes, or record a call in your browser once the interviewer has agreed. Rewind quotes your own words,
        shows the moments that likely cost you, and lets you practise those exact questions right away.
      </p>

      <div className="mt-6 flex flex-col gap-3">
        <Link
          href="/debrief/new"
          data-testid="home-debrief"
          className="flex min-h-16 items-center justify-center gap-3 rounded-2xl bg-brand px-4 text-xl font-bold text-white shadow-sm active:opacity-90"
        >
          <span aria-hidden>🔁</span> Debrief an interview
        </Link>
        <Link
          href={`/debrief/${DEMO_LIVE_SESSION_ID}`}
          data-testid="home-demo"
          className="flex min-h-14 items-center justify-center gap-2 rounded-2xl border border-line bg-card px-4 text-base font-semibold text-brand"
        >
          See a sample report <DemoBadge />
        </Link>
        <Link href="/practise/new" data-testid="home-practise" className="flex min-h-12 items-center justify-center rounded-xl px-4 text-base font-semibold text-brand">
          Interview soon? Practise out loud (preview) →
        </Link>
      </div>

      <section aria-labelledby="roadmap-heading" className="mt-10">
        <h2 id="roadmap-heading" className="text-sm font-bold uppercase tracking-wide text-muted">
          Roadmap preview
        </h2>
        <p className="mb-3 text-base text-muted">Early prototypes of what comes after the debrief. Not part of this round&apos;s scope.</p>
        <nav className="flex flex-col gap-3" aria-label="Roadmap preview">
          {roadmap.map((t) => (
            <Link key={t.href} href={t.href} className="flex min-h-20 items-center gap-4 rounded-2xl border border-dashed border-line bg-card p-4 active:bg-brand-soft">
              <span className="text-3xl" aria-hidden>
                {t.icon}
              </span>
              <span>
                <span className="block text-lg font-bold">{t.title}</span>
                <span className="block text-base text-muted">{t.desc}</span>
              </span>
            </Link>
          ))}
        </nav>
      </section>
    </Shell>
  );
}
