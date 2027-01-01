import type { ReactNode } from "react";

/** The plain reading layout that Privacy and Terms share. */
export function PolicyPage({ title, updated, intro, children }: { title: string; updated: string; intro: string; children: ReactNode }) {
  return (
    <div className="wrap min-h-[70vh] py-10 lg:py-16">
      <article className="mx-auto max-w-2xl text-lg">
        <h1 className="display text-4xl text-brand sm:text-5xl">{title}</h1>
        <p className="mt-3 text-base text-ink/75">Last updated {updated}</p>
        <p className="mt-6">{intro}</p>
        {children}
      </article>
    </div>
  );
}

export function PolicyPart({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-9 space-y-3">
      <h2 className="text-2xl font-black text-brand">{title}</h2>
      {children}
    </section>
  );
}

export const policyList = "list-disc space-y-2 pl-6";
export const CampEmail = () => <a href="mailto:theacappellaworkshop@gmail.com" className="link-drawn break-words font-bold text-brand">theacappellaworkshop@gmail.com</a>;
