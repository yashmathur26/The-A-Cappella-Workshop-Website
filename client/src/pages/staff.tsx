import { PageBanner } from "@/components/PageBanner";
import { StaffAvatar } from "@/components/StaffAvatar";
import { delay, useReveal } from "@/hooks/use-reveal";
import { SEASON } from "@/lib/season";
import { getRoster, type StaffGroup } from "@/lib/staff-roster";

function WeekSection({ week, shaded }: { week: StaffGroup; shaded: boolean }) {
  return (
    <section className={shaded ? "bg-mist" : undefined}>
      <div className="wrap grid gap-10 py-14 lg:grid-cols-[1fr_2.4fr] lg:gap-16 lg:py-20">
        <header data-reveal="" className="lg:sticky lg:top-32 lg:self-start">
          <p className="text-lg font-bold text-brand-second">{week.title}</p>
          <h2 className="display mt-1 text-[1.8rem] lg:whitespace-nowrap text-brand">{week.dates}</h2>
          <p className="mt-4 font-bold">{week.venue}</p>
          <p>
            {week.teachers.length} {week.teachers.length === 1 ? "teacher" : "teachers"}
            {week.tas.length > 0 && ` · ${week.tas.length} ${week.tas.length === 1 ? "TA" : "TAs"}`}
          </p>
        </header>

        <div>
          <div className="grid grid-cols-2 gap-x-5 gap-y-8 sm:grid-cols-3">
            {week.teachers.map((t, i) => (
              <div key={`${week.id}-t-${t.key}-${i}`} data-reveal="photo" style={delay(i)}>
                <StaffAvatar name={t.name} photo={t.photo} variant="teacher" />
                <p className="mt-3 text-xl font-black leading-tight text-brand">{t.name}</p>
                <p>Teacher</p>
              </div>
            ))}
          </div>

          {week.tas.length > 0 && (
            <div className="mt-10 border-t border-line pt-6">
              <h3 className="text-lg font-black text-brand">Teaching Assistants</h3>
              <div className="mt-5 grid grid-cols-3 gap-x-4 gap-y-6 sm:grid-cols-4 lg:grid-cols-5">
                {week.tas.map((a, i) => (
                  <div key={`${week.id}-a-${a.key}-${i}`} data-reveal="photo" style={delay(i)}>
                    <StaffAvatar name={a.name} photo={a.photo} variant="ta" />
                    <p className="mt-2 text-base font-bold leading-tight">{a.name}</p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

export default function Staff() {
  useReveal();

  return (
    <div>
      <PageBanner eyebrow={`${SEASON} staff coming soon`} title={<>Meet Our Teachers &amp; TAs</>}>
        <p>
          The exceptional student musicians who led The&nbsp;&rsquo;Shop last
          summer, week by week. Teachers led each session; teaching assistants
          supported every group along the way.
        </p>
      </PageBanner>

      {getRoster().map((week, i) => (
        <WeekSection key={week.id} week={week} shaded={i % 2 === 1} />
      ))}
    </div>
  );
}
