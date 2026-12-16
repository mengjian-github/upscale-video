import Link from "next/link";

type Cta = { label: string; href: string; primary?: boolean };

// A page's approved call-to-action row, rendered straight from content.<page>.ctas.
export default function PageActions({ ctas }: { ctas?: Cta[] }) {
  if (!ctas?.length) return null;
  return (
    <p className="page-actions">
      {ctas.map((cta) => (
        <Link
          key={cta.href + cta.label}
          href={cta.href}
          className={cta.primary ? "ss-primary ss-btn" : "ss-btn ss-secondary"}
        >
          {cta.label}
        </Link>
      ))}
    </p>
  );
}
