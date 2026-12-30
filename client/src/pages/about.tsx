import { PageBanner } from '@/components/PageBanner';
import { Eyebrow } from '@/components/ui/eyebrow';
import { STAFF_BIOS } from '@/lib/constants';
import { useLocation } from '@/contexts/LocationContext';
import { delay, useReveal } from '@/hooks/use-reveal';
import aboutImg from "@gallery/home/about.jpg";
import programImg from "@gallery/home/m4.jpg";
import adamPhoto from "@assets/Screenshot_2025-12-23_at_10.08.52_PM_1766545735728.png";

const ADAM_STAFF = [
  {
    id: "adam",
    name: "Adam Bernstein",
    title: "Director",
    bio: "Adam Bernstein is a singer, pianist, music educator, and vocal and instrumental arranger from Lexington, MA. He graduated from Tufts University with a BA in Music, where he sang with the internationally-recognized a cappella group the Beelzebubs, ran varsity track, and studied abroad in Madrid. Now, Adam plays keys in a local band called Sunnydaze, leads an 80-person choir called Rock Voices Newton, and daylights as a private lessons instructor at The Real School of Music. He is a proud alum of the Lexington High School Madrigal Singers and Rock, Paper, Scissors, and couldn't be more excited to be bringing the workshop to new audiences this summer!",
    imageUrl: adamPhoto,
    imageClassName: "",
  }
];

const FEATURES = [
  {
    title: "Teacher-guided rehearsal and performance",
    body: "Build confidence and explore musicality, vocal technique, and leadership.",
  },
  {
    title: "Skills that last",
    body: "Beatboxing, music theory, arranging, songwriting, and solo singing technique to grow students into stronger musicians.",
  },
  {
    title: "End-of-week performance",
    body: "Families, friends, and community members invited on Friday to celebrate students' work and musical journey.",
  },
];

export default function About() {
  const { currentLocation } = useLocation();

  useReveal([currentLocation]);

  const isLeadershipPlural = !(currentLocation === 'newton-wellesley' || currentLocation === 'wayland');

  return (
    <div>
      <PageBanner
        eyebrow="About Us"
        image={aboutImg}
        imageClassName="object-[50%_65%]"
        title={<>About The A Cappella Workshop{currentLocation === 'newton-wellesley' ? ' — Newton' : currentLocation === 'wayland' ? ' — Wayland' : ''}</>}
      />

      <section className="wrap grid gap-6 pb-16 pt-10 lg:grid-cols-[1fr_1.7fr] lg:gap-20 lg:pb-24 lg:pt-14">
        <div data-reveal="">
          <Eyebrow>About The 'Shop</Eyebrow>
          <h2 className="display mt-2 text-3xl text-brand lg:text-4xl">What is The A Cappella Workshop?</h2>
        </div>
        <p data-reveal="" style={delay(1)} className="text-lg leading-relaxed lg:text-xl lg:leading-relaxed">
          Founded in 2015 by a group of Lexington High School students, The A Cappella Workshop (The 'Shop) is a beloved community program where rising 6th-9th grade students dive into the world of a cappella through large group performances while exploring musicality, vocal technique, music theory, and more! Our environment is friendly and high-energy and guides students through learning how to listen, blend, keep time, lead, and perform with confidence. Taught by exceptional student teachers from local high school a cappella programs, The 'Shop guides both beginners and experienced singers through a week of making music, learning new skills, and having fun. Each week ends with a performance for families, friends, and community members to showcase the students' work. Secure your spot for summer 2027 TODAY!
        </p>
      </section>

      {/* Three colour blocks, edge to edge */}
      <section>
        <div className="wrap pb-8" data-reveal="">
          <Eyebrow>Why The 'Shop</Eyebrow>
          <h2 className="display mt-2 text-3xl text-brand lg:text-[2.6rem]">What Makes Us Special</h2>
        </div>
        <div className="grid text-white lg:grid-cols-3">
          {FEATURES.map(({ title, body }, i) => (
            <div key={title} className={`py-12 pr-6 lg:py-16 lg:pr-10 ${['bleed-l bg-brand', 'bg-brand-second pl-6 lg:pl-10', 'bg-brand-third pl-6 lg:pl-10'][i]}`}>
              <div data-reveal="" style={delay(i)}>
                <h3 className="text-2xl font-black leading-tight">{title}</h3>
                <p className="mt-4 text-lg">{body}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="grid bg-mist lg:grid-cols-2">
        <div data-reveal="photo">
          <div className="photo aspect-[4/3] lg:aspect-auto lg:h-full">
            <img src={programImg} alt="" loading="lazy" />
          </div>
        </div>
        <div className="px-6 py-14 lg:px-16 lg:py-24">
          <div data-reveal="" className="max-w-xl">
            <Eyebrow>How the Week Works</Eyebrow>
            <h2 className="display mt-2 text-3xl text-brand lg:text-[2.6rem]">Our Program</h2>
            <p className="mt-6">
              The first day of the workshop centers around group bonding between students and staff, vocal range testing, and song selection, setting the stage for a fun and successful week! From there, students learn, rehearse, and workshop repertoire for the Friday showcase, rotate through skill specific "tracks" (beatboxing, a cappella arranging, music theory, songwriting, and more), and prepare short mock solos to receive supportive, helpful feedback from our experienced teachers.
            </p>
          </div>
        </div>
      </section>

      <section className="wrap py-16 lg:py-24">
        <div data-reveal="">
          <Eyebrow>Leadership</Eyebrow>
          <h2 className="display mt-2 text-3xl text-brand lg:text-[2.6rem]">{isLeadershipPlural ? 'Meet the Co-Presidents' : 'Meet the President'}</h2>
        </div>
        <div className="mt-10 space-y-12 lg:space-y-16">
          {(isLeadershipPlural ? STAFF_BIOS : ADAM_STAFF).map((staff) => (
            <article key={staff.id} className="grid gap-6 sm:grid-cols-[220px_1fr] sm:gap-10 lg:grid-cols-[300px_1fr] lg:gap-16">
              <div data-reveal="photo">
                <div className="photo aspect-square max-w-[300px]">
                  <img src={staff.imageUrl} alt={`${staff.name} headshot`} className={staff.imageClassName || ''} />
                </div>
              </div>
              <div data-reveal="" style={delay(1)} className="self-center">
                <h3 className="text-2xl font-black text-brand lg:text-3xl">{staff.name}</h3>
                <p className="font-bold text-brand-second">{staff.title}</p>
                <p className="mt-4 max-w-2xl">{staff.bio}</p>
              </div>
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}
