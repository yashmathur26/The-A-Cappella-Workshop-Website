import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { PageBanner } from '@/components/PageBanner';
import { delay, useReveal } from '@/hooks/use-reveal';
import { LOCATIONS_COMING_SOON, WEEKS_ANNOUNCED, WEEKS_COMING_SOON } from '@/lib/season';
import { useLocation } from '@/contexts/LocationContext';
import bannerImg from '@gallery/home/cta.jpg';

export default function FAQ() {
  const [openSection, setOpenSection] = useState<string | null>(null);
  const { currentLocation, locationData } = useLocation();

  const getFAQSections = () => [
    {
      id: 'general',
      title: 'General Camp Information',
      content: (
        <div>
          <h4 className="font-black text-brand">Who is the workshop for?</h4>
          <p>
            The A Cappella Workshop is designed for rising 6th, 7th, 8th, and 9th graders who are passionate about singing and want to explore the exciting world of a cappella performance. Whether you're a seasoned choir member or just beginning your musical journey, our program welcomes all skill levels!
          </p>
        </div>
      )
    },
    {
      id: 'schedule',
      title: 'Schedule & Logistics',
      content: (
        <div className="space-y-5">
          <div>
            <h4 className="font-black text-brand">Location:</h4>
            {!WEEKS_ANNOUNCED ? (
              <p>{LOCATIONS_COMING_SOON}</p>
            ) : currentLocation === 'lexington' ? (
              <div className="space-y-3">
                <div>
                  <p className="font-bold">Temple Emunah</p>
                  <p>9 Piper Rd, Lexington, MA 02421</p>
                  <p>{WEEKS_COMING_SOON}</p>
                </div>
                <div>
                  <p className="font-bold">Follen Church</p>
                  <p>755 Massachusetts Avenue, Lexington, MA 02420</p>
                  <p>{WEEKS_COMING_SOON}</p>
                </div>
              </div>
            ) : (
              <p>{locationData[currentLocation].address}, {locationData[currentLocation].addressLine2}</p>
            )}
          </div>
          <div>
            <h4 className="font-black text-brand">Dates:</h4>
            <p>{WEEKS_COMING_SOON}</p>
          </div>
          <div>
            <h4 className="font-black text-brand">Who:</h4>
            <p>For rising 6th, 7th, 8th, and 9th graders</p>
          </div>
          <div>
            <h4 className="font-black text-brand">Price:</h4>
            <p>${locationData[currentLocation].pricing.full} per week</p>
          </div>
          <div>
            <h4 className="font-black text-brand">Drop-off & Pick-up:</h4>
            <p>
              {currentLocation === 'lexington' ?
                'Our staff will be available at the main entrance each morning to greet students and ensure a smooth start to each day! Drop off occurs between 8:45-9am and pick-up occurs between 3:45-4pm. Parents and guardians can communicate changes to their drop-off and pick-up plans via email to theacappellaworkshop@gmail.com' :
                'Our welcoming staff will be available at the main entrance each morning to greet students and ensure a smooth start to each day. Parents and guardians can expect prompt communication about pick-up procedures and any daily updates.'
              }
            </p>
          </div>
          <div>
            <h4 className="font-black text-brand">{currentLocation === 'lexington' ? 'End-of-Week Showcase:' : 'Weekly Showcase:'}</h4>
            <p>
              {currentLocation === 'lexington' ?
                'Every week culminates in a final performance showcase on Friday at 4:00 PM, where family, friends, and community members are invited to celebrate the incredible musical growth and achievements of our students.' :
                'Every week culminates in an exciting performance showcase on Friday at 4:00 PM, where family and friends are warmly invited to celebrate the incredible musical growth and achievements of our students. This performance represents the collaborative work and individual progress made throughout the week.'
              }
            </p>
          </div>
        </div>
      )
    },
    {
      id: 'curriculum',
      title: 'Curriculum & Experience',
      content: (
        <div>
          <p>
            Students spend the week learning the various aspects of a cappella performance. The first day of the workshop centers around group bonding between students and staff, vocal range testing, and song selection, setting the stage for a fun and successful week! From there, students learn, rehearse, and workshop repertoire for the Friday showcase, rotate through skill specific "tracks" (beatboxing, a cappella arranging, music theory, songwriting, and more), and prepare short mock solos to receive supportive, helpful feedback from our experienced teachers. We're always amazed by the growth and leadership students show by Friday!
          </p>
        </div>
      )
    },
    {
      id: 'payment',
      title: 'Registration & Payment',
      content: (
        <div className="space-y-5">
          <div>
            <h4 className="font-black text-brand">Tuition:</h4>
            <p>${locationData[currentLocation].pricing.full} per week.</p>
          </div>
          <div>
            <h4 className="font-black text-brand">Payment Options:</h4>
            <p>
              {currentLocation === 'lexington' ?
                `You can choose to pay the full tuition amount upfront, or secure your spot with a $${locationData[currentLocation].pricing.deposit} non-refundable deposit and pay the remaining balance ($${locationData[currentLocation].pricing.full - locationData[currentLocation].pricing.deposit}) via invoice prior to the start of the program. To inquire about financial aid, please email us at theacappellaworkshop@gmail.com.` :
                `You can choose to pay the full tuition amount upfront, or secure your spot with a $${locationData[currentLocation].pricing.deposit} non-refundable deposit and pay the remaining balance ($${locationData[currentLocation].pricing.full - locationData[currentLocation].pricing.deposit}) via invoice prior to the start of the program.`
              }
            </p>
          </div>
          <div>
            <h4 className="font-black text-brand">Refunds:</h4>
            <p>Once a session starts, tuition is non-refundable.</p>
          </div>
          {currentLocation === 'lexington' && (
            <div>
              <h4 className="font-black text-brand">Multiple weeks:</h4>
              <p>Families may enroll in one or multiple weeks.</p>
            </div>
          )}
        </div>
      )
    },
    {
      id: 'safety',
      title: 'Supervision & Safety',
      content: (
        <div>
          <p>
            Each week is led by 2 teachers and 3-4 teaching assistants, who are all exceptional, experienced members of local a cappella and choral programs. Students are supervised throughout the day in a positive, inclusive environment. During registration, families can share allergies or health needs which our staff carefully accommodates to help every student feel safe, comfortable, and included.
          </p>
        </div>
      )
    }
  ];

  const FAQ_SECTIONS = getFAQSections();

  useReveal([currentLocation]);

  const toggleSection = (sectionId: string) => {
    setOpenSection(openSection === sectionId ? null : sectionId);
  };

  return (
    <div>
      <PageBanner
        eyebrow="Questions & Answers"
        image={bannerImg}
        imageClassName="object-[50%_45%]"
        title="Frequently Asked Questions"
      />

      <div className="wrap grid gap-12 pb-20 pt-10 lg:grid-cols-[2.2fr_1fr] lg:gap-20 lg:pb-28 lg:pt-16">
        <div className="border-b border-line">
          {FAQ_SECTIONS.map((section, i) => {
            const isOpen = openSection === section.id;
            return (
              <div key={section.id} data-reveal="" style={delay(i)} className="border-t border-line">
                <h2>
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    aria-controls={`faq-${section.id}`}
                    onClick={() => toggleSection(section.id)}
                    className="group flex w-full items-center justify-between gap-6 py-6 text-left text-xl font-bold text-brand lg:text-2xl"
                  >
                    <span className="transition-transform duration-500 ease-out group-hover:translate-x-1.5">{section.title}</span>
                    <ChevronDown size={24} className={`shrink-0 transition-transform duration-500 ease-out ${isOpen ? 'rotate-180' : ''}`} />
                  </button>
                </h2>
                <div id={`faq-${section.id}`} className="fold" data-open={isOpen}>
                  <div>
                    <div className="max-w-2xl pb-8">{section.content}</div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        <div data-reveal="" className="self-start bg-brand p-8 text-white lg:sticky lg:top-32">
          <p className="text-2xl font-black leading-tight">Still have questions?</p>
          <a href="mailto:info@acappellaworkshop.com" className="btn btn-white mt-6">
            Email us!
          </a>
        </div>
      </div>
    </div>
  );
}
