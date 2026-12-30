import { Link } from 'wouter';
import { ArrowRight } from 'lucide-react';
import { Eyebrow } from '@/components/ui/eyebrow';
import { delay, useReveal } from '@/hooks/use-reveal';
import { useLocation } from '@/contexts/LocationContext';
import { ROSTER } from '@/lib/staff-roster';
import { getWeekStatus } from '@/lib/camp-weeks';
import { LOCATIONS_COMING_SOON, SEASON, WEEKS_ANNOUNCED, WEEKS_COMING_SOON } from '@/lib/season';

// Web-optimized camp photography (see Website Pictures Lexington/home).
import heroImg from "@gallery/home/hero.jpg";
import aboutImg from "@gallery/home/about.jpg";
import ctaImg from "@gallery/home/cta.jpg";
import moment1 from "@gallery/home/m1.jpg";
import moment2 from "@gallery/home/m2.jpg";
import moment3 from "@gallery/home/m3.jpg";
import moment4 from "@gallery/home/m4.jpg";

const VENUE_MAPS = [
  {
    name: 'Temple Emunah',
    weeks: WEEKS_COMING_SOON,
    mapUrl: 'https://www.google.com/maps/embed?pb=!1m18!1m12!1m3!1d2944.123456789!2d-71.2271715!3d42.4208445!2m3!1f0!2f0!3f0!3m2!1i1024!2i768!4f13.1!3m3!1m2!1s0x89e39da7cf60964d%3A0xb9185605b60e37d8!2sTemple%20Emunah!5e0!3m2!1sen!2sus!4v1692820800000!5m2!1sen!2sus',
  },
  {
    name: 'Follen Church',
    weeks: WEEKS_COMING_SOON,
    mapUrl: 'https://www.google.com/maps/embed?pb=!1m18!1m12!1m3!1d5889.806471077892!2d-71.20957172382262!3d42.4297945306929!2m3!1f0!2f0!3f0!3m2!1i1024!2i768!4f13.1!3m3!1m2!1s0x89e39d9180f2a243%3A0xcb6c786189931c66!2sFollen%20Church!5e0!3m2!1sen!2sus!4v1768470391604!5m2!1sen!2sus',
  },
];

function teaserFaces() {
  const seen = new Set<string>();
  const out: { key: string; name: string; photo?: string }[] = [];
  for (const wk of ROSTER) {
    for (const p of [...wk.teachers, ...wk.tas]) {
      if (p.photo && !seen.has(p.key)) { seen.add(p.key); out.push(p); }
    }
  }
  return out;
}

export default function Home() {
  const { currentLocation, locationData } = useLocation();
  const isLex = currentLocation === 'lexington';
  const weeks = locationData[currentLocation].weeks;

  // Remaining weeks first, finished ones after. `number` preserves each week's
  // original position so the badge still reads "3" for the third week of the
  // summer; sort() is stable, so calendar order holds within each group.
  const orderedWeeks = weeks
    .map((week, index) => ({ week, number: index + 1 }))
    .sort((a, b) =>
      Number(getWeekStatus(a.week.id) !== 'upcoming') -
      Number(getWeekStatus(b.week.id) !== 'upcoming'),
    );

  const getRegistrationUrl = () => {
    if (currentLocation === 'newton-wellesley') return '/newton/register';
    if (currentLocation === 'wayland') return '/wayland/register';
    return '/camp-registration';
  };

  useReveal([currentLocation]);

  const faces = teaserFaces();
  const extraFaces = Math.max(0, faces.length - 7);

  const stats = [
    { value: 'Est. 2015', label: 'A community tradition' },
    { value: 'Grades 6–9', label: 'Rising students' },
    {
      value: WEEKS_ANNOUNCED ? `${weeks.length} ${weeks.length === 1 ? 'week' : 'weeks'}` : 'Weeks coming soon',
      label: SEASON,
    },
    { value: 'Friday', label: 'Showcase each week' },
  ];

  return (
    <div>
      {/* Hero: full-bleed photo, title label sitting on its lower edge */}
      <section>
        <div className="relative h-[56vh] min-h-[360px] overflow-hidden bg-brand-deep lg:h-[68vh] lg:max-h-[760px]">
          <img src={heroImg} alt="A Cappella Workshop campers performing" className="hero-settle h-full w-full object-cover object-[50%_62%]" />
          <div className="absolute inset-x-0 bottom-0">
            <div className="wrap pb-7 lg:pb-10">
              <h1 className="display title-wipe -ml-[0.22em] text-[2.1rem] sm:text-6xl lg:text-7xl">
                <span className="title-label">
                  {locationData[currentLocation].name} <br />A&nbsp;Cappella Workshop
                </span>
              </h1>
            </div>
          </div>
        </div>

        <div className="wrap flex flex-col gap-8 py-10 lg:flex-row lg:items-center lg:justify-between lg:py-12">
          <div>
            <div className="rise" style={delay(1)}>
              <Eyebrow>{SEASON} · Lexington, Massachusetts</Eyebrow>
            </div>
            <p className="rise mt-1 text-2xl lg:text-[1.75rem] lg:leading-snug" style={delay(2)}>
              {locationData[currentLocation].heroSubtitle}
            </p>
          </div>
          <div className="rise flex flex-col gap-3 sm:flex-row" style={delay(3)}>
            <Link href={getRegistrationUrl()} className="btn">Register Now</Link>
            {isLex && <Link href="/staff" className="btn btn-line">Meet the teachers</Link>}
          </div>
        </div>
      </section>

      <section className="wrap">
        <dl className="grid grid-cols-2 border-y border-line md:grid-cols-4">
          {stats.map((st, i) => (
            <div
              key={st.label}
              data-reveal=""
              style={delay(i)}
              className="flex flex-col-reverse justify-end py-6 pr-4 md:border-l md:border-line md:px-7 md:first:border-l-0 md:first:pl-0"
            >
              <dt className="text-base text-ink/75">{st.label}</dt>
              <dd className="text-2xl font-black text-brand">{st.value}</dd>
            </div>
          ))}
        </dl>
      </section>

      {/* About */}
      <section className="wrap grid items-center gap-10 py-16 lg:grid-cols-2 lg:gap-20 lg:py-24">
        <div data-reveal="">
          <Eyebrow>About The 'Shop</Eyebrow>
          <h2 className="display mt-2 text-3xl text-brand lg:text-[2.6rem]">
            A week of music, friendship, and growth.
          </h2>
          <p className="mt-6">
            Founded in 2015 by a group of Lexington High School students, The A Cappella Workshop (The 'Shop) is a beloved community program where rising 6th-9th grade students dive into the world of a cappella through large group performances while exploring musicality, vocal technique, music theory, and more! Our environment is friendly and high-energy and guides students through learning how to listen, blend, keep time, lead, and perform with confidence.
          </p>
          <p className="mt-4">
            Taught by exceptional student teachers from local high school a cappella programs, The 'Shop guides both beginners and experienced singers through a week of making music, learning new skills, and having fun. Each week ends with a performance for families, friends, and community members to showcase the students' work.
          </p>
          <Link href="/about" className="link-drawn mt-7 inline-block font-bold text-brand">
            More about the program
          </Link>
        </div>
        <div data-reveal="photo" className="relative">
          <div className="photo aspect-[4/3] lg:aspect-[5/6]">
            <img src={aboutImg} alt="Students rehearsing at the workshop" className="object-[62%_50%]" />
          </div>
          <div className="absolute bottom-0 left-0 bg-brand px-6 py-4 text-white">
            <p className="text-2xl font-black leading-tight">{SEASON}</p>
            <p>Registration {WEEKS_ANNOUNCED ? 'open' : 'coming soon'}</p>
          </div>
        </div>
      </section>

      {/* Moments: edge-to-edge photo wall with the heading as one of its tiles */}
      {isLex && (
        <section className="grid grid-cols-2 lg:grid-cols-[repeat(15,minmax(0,1fr))]">
          <div className="bleed-l col-span-2 flex flex-col justify-center bg-brand-second py-14 pr-6 text-white lg:col-span-6">
            <div data-reveal="">
              <p className="text-lg font-bold">From past summers</p>
              <h2 className="display mt-2 text-3xl lg:text-[2.6rem]">Moments from the 'Shop</h2>
              <Link href="/gallery" className="btn btn-line-white mt-8">View gallery</Link>
            </div>
          </div>
          <div data-reveal="photo" className="col-span-2 lg:col-span-9">
            <div className="photo aspect-[16/9] lg:aspect-auto lg:h-[520px]">
              <img src={moment1} alt="Camp performance" loading="lazy" />
            </div>
          </div>
          <div data-reveal="photo" className="col-span-2 lg:col-span-5">
            <div className="photo aspect-[4/3]"><img src={moment2} alt="Students singing" loading="lazy" /></div>
          </div>
          <div data-reveal="photo" style={delay(1)} className="lg:col-span-5">
            <div className="photo aspect-[4/3]"><img src={moment3} alt="Group rehearsal" loading="lazy" /></div>
          </div>
          <div data-reveal="photo" style={delay(2)} className="lg:col-span-5">
            <div className="photo aspect-[4/3]"><img src={moment4} alt="Workshop discussion" loading="lazy" /></div>
          </div>
        </section>
      )}

      {/* Weeks */}
      <section className="wrap grid gap-10 py-16 lg:grid-cols-[1fr_1.7fr] lg:gap-20 lg:py-24">
        <div data-reveal="" className="lg:sticky lg:top-32 lg:self-start">
          <Eyebrow>Sessions</Eyebrow>
          <h2 className="display mt-2 text-3xl text-brand lg:text-[2.6rem]">Weeks Running</h2>
          <p className="mt-4">Each session runs Monday–Friday, 9:00 AM – 4:00 PM.</p>
        </div>
        {!WEEKS_ANNOUNCED && (
          <div data-reveal="" style={delay(1)} className="self-start border-y border-line py-10">
            <p className="text-3xl font-black leading-tight text-brand lg:text-4xl">{WEEKS_COMING_SOON}</p>
            <p className="mt-3 text-lg">
              Dates and registration will be posted here. Questions? Email{' '}
              <a href="mailto:theacappellaworkshop@gmail.com" className="link-drawn break-words font-bold text-brand">theacappellaworkshop@gmail.com</a>
            </p>
          </div>
        )}
        {WEEKS_ANNOUNCED && <div className="self-start border-b border-line">
          {orderedWeeks.map(({ week, number }, i) => {
            // Weeks that have already started are shown greyed out and are
            // not links — only remaining weeks route to registration.
            const status = getWeekStatus(week.id);
            const isClosed = status !== 'upcoming';

            const body = (
              <>
                <span className={`w-10 shrink-0 text-4xl font-black leading-none tabular-nums ${isClosed ? 'text-ink/50' : 'text-brand-second'}`}>
                  {number}
                </span>
                <span className="min-w-0 flex-1">
                  <span className={`block text-xl font-bold leading-snug tabular-nums lg:text-2xl ${isClosed ? 'text-ink/65' : 'text-brand'}`}>
                    {week.label}
                  </span>
                  {week.venue && <span className={isClosed ? 'text-ink/65' : ''}>{week.venue.name}</span>}
                </span>
                {isClosed ? (
                  <span className="shrink-0 text-ink/65">
                    {status === 'in-progress' ? 'In session' : 'Completed'}
                  </span>
                ) : (
                  <span className="inline-flex shrink-0 items-center gap-2 pr-2 font-black uppercase text-brand">
                    Register
                    <ArrowRight size={20} strokeWidth={2.5} className="transition-transform duration-300 group-hover:translate-x-1.5" />
                  </span>
                )}
              </>
            );
            const row = 'flex items-center gap-4 border-t border-line py-6 sm:gap-6';

            return (
              <div key={week.id} data-reveal="" style={delay(i)}>
                {isClosed ? (
                  <div className={row}>{body}</div>
                ) : (
                  <Link
                    href={`${getRegistrationUrl()}#week-${week.id}`}
                    className={`group ${row}`}
                  >
                    {body}
                  </Link>
                )}
              </div>
            );
          })}
        </div>}
      </section>

      {/* Teachers */}
      {isLex && faces.length > 0 && (
        <section className="grid bg-brand-third text-white lg:grid-cols-[2fr_3fr]">
          <div className="bleed-l flex items-center py-14 pr-6">
            <div data-reveal="">
              <p className="text-lg font-bold">Our Staff</p>
              <h2 className="display mt-2 text-3xl lg:text-[2.6rem]">
                Taught by exceptional student musicians
              </h2>
              <Link href="/staff" className="btn btn-white mt-8 !text-brand-third">
                Meet all teachers &amp; TAs
              </Link>
            </div>
          </div>
          <div className="grid grid-cols-4">
            {faces.slice(0, 7).map((p, i) => (
              <div key={p.key} data-reveal="photo" style={delay(i % 4)}>
                <div className="photo aspect-square">
                  <img src={p.photo} alt={p.name} loading="lazy" />
                </div>
              </div>
            ))}
            {extraFaces > 0 && (
              <div className="flex aspect-square items-center justify-center text-3xl font-black sm:text-5xl">
                +{extraFaces}
              </div>
            )}
          </div>
        </section>
      )}

      {/* Find us */}
      <section className="bg-mist py-16 lg:py-24">
        <div className="wrap grid gap-12 lg:grid-cols-[1fr_1.7fr] lg:gap-20">
          <div data-reveal="">
            <Eyebrow>Visit &amp; Contact</Eyebrow>
            <h2 className="display mt-2 text-3xl text-brand lg:text-[2.6rem]">Find Us</h2>
            <h3 className="mt-8 font-black text-brand">Phone</h3>
            <p>{locationData[currentLocation].phone}</p>
            <h3 className="mt-5 font-black text-brand">Email</h3>
            <p className="break-words">theacappellaworkshop@gmail.com</p>
            <h3 className="mt-5 font-black text-brand">Address</h3>
            {!WEEKS_ANNOUNCED ? (
              <p>{LOCATIONS_COMING_SOON}</p>
            ) : isLex ? (
              <>
                <p className="font-bold">Temple Emunah</p>
                <p>9 Piper Rd, Lexington, MA 02421</p>
                <p className="mt-3 font-bold">Follen Church</p>
                <p>755 Massachusetts Avenue, Lexington, MA 02420</p>
              </>
            ) : (
              <>
                <p>{locationData[currentLocation].address}</p>
                <p>{locationData[currentLocation].addressLine2}</p>
              </>
            )}
          </div>

          {!WEEKS_ANNOUNCED ? (
            <div data-reveal="" style={delay(1)} className="self-start border-y border-line py-10">
              <p className="text-3xl font-black leading-tight text-brand lg:text-4xl">{LOCATIONS_COMING_SOON}</p>
              <p className="mt-3 text-lg">Addresses and maps will be posted here.</p>
            </div>
          ) : isLex ? (
            <div className="space-y-10">
              {VENUE_MAPS.map((venue, i) => (
                <div key={venue.name} data-reveal="" style={delay(i + 1)}>
                  <h3 className="text-xl font-black text-brand">{venue.name}</h3>
                  <p className="mb-4 mt-1">{venue.weeks}</p>
                  <iframe src={venue.mapUrl} className="h-72 w-full border-0" allowFullScreen loading="lazy" referrerPolicy="no-referrer-when-downgrade" title={`${venue.name} Location`} />
                </div>
              ))}
            </div>
          ) : (
            <div data-reveal="" style={delay(1)}>
              <p className="text-xl font-black text-brand">{locationData[currentLocation].address}</p>
              <p className="mb-4 mt-1">{locationData[currentLocation].addressLine2}</p>
              <iframe src={locationData[currentLocation].mapUrl} className="h-96 w-full border-0" allowFullScreen loading="lazy" referrerPolicy="no-referrer-when-downgrade" title={`${locationData[currentLocation].name} Location`} />
            </div>
          )}
        </div>
      </section>

      {/* Closing call to action */}
      <section className="relative flex min-h-[520px] items-end overflow-hidden bg-brand-deep lg:min-h-[640px]">
        <img src={ctaImg} alt="" aria-hidden className="absolute inset-0 h-full w-full object-cover" />
        <div className="absolute inset-0 bg-gradient-to-t from-brand-deep via-brand-deep/75 to-transparent" />
        <div data-reveal="" className="wrap relative pb-14 pt-64 text-center text-white lg:pb-20">
          <h2 className="display text-4xl lg:text-6xl">Ready to sing?</h2>
          <p className="mx-auto mt-4 max-w-xl text-xl">Join us for an unforgettable week of music, friendship, and growth.</p>
          <Link href={getRegistrationUrl()} className="btn btn-white mt-8">Register Now</Link>
        </div>
      </section>
    </div>
  );
}
