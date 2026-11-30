import Link from "next/link";
import { Shell } from "@/components/ui";

const tiles = [
  { href: "/practise/new", title: "Practise", desc: "A mock interview out loud, with honest feedback on every answer.", icon: "🎙️" },
  { href: "/debrief/new", title: "Debrief", desc: "Just had a real interview? Talk it through and find where it slipped.", icon: "🔁" },
  { href: "/progress", title: "Progress", desc: "The patterns that keep showing up across your sessions.", icon: "📈" },
];

export default function Home() {
  return (
    <Shell>
      <h1 className="text-[1.8rem] font-bold leading-tight">Don’t fail the same interview twice.</h1>
      <p className="mt-2 text-lg text-muted">Answer out loud, see exactly what to fix, and say it again until it lands.</p>
      <nav className="mt-6 flex flex-col gap-3" aria-label="Main">
        {tiles.map((t) => (
          <Link
            key={t.href}
            href={t.href}
            className="flex min-h-24 items-center gap-4 rounded-2xl border border-line bg-card p-4 shadow-sm active:bg-brand-soft"
          >
            <span className="text-4xl" aria-hidden>
              {t.icon}
            </span>
            <span>
              <span className="block text-xl font-bold">{t.title}</span>
              <span className="block text-base text-muted">{t.desc}</span>
            </span>
          </Link>
        ))}
      </nav>
    </Shell>
  );
}
