import { createContext, useContext, useState, useEffect, ReactNode } from 'react';
import { DEPOSIT_DOLLARS } from '@shared/promo';
import { isShown, settings, weekLabel, weeksFor, type CampWeekSetting } from '@shared/site-settings';
import { formEmbedUrl } from '@/lib/registration-form-urls';

export type Location = 'lexington' | 'newton-wellesley' | 'wayland';

export type CampWeek = CampWeekSetting & { label: string };

interface LocationData {
  name: string;
  fullName: string;
  heroTitle: string;
  heroSubtitle: string;
  phone: string;
  colors: {
    primary: string;
    accent: string;
    gradient: string;
  };
  weeks: CampWeek[];
  /** Each place its weeks are held, with those weeks. */
  venues: { name: string; address: string; mapUrl: string; weeks: CampWeek[] }[];
  pricing: {
    deposit: number;
    /** "$500", or "$500 to $600" when weeks differ. */
    fullText: string;
    restText: string;
  };
  /** Google Form or Typeform embed URL (e.g. https://form.typeform.com/to/XXXXX) */
  formUrl?: string;
  /** Google Form only: entry ID for session field (Get pre-filled link). Not used for Typeform. */
  formSessionIdEntryId?: string;
}

interface LocationContextType {
  currentLocation: Location;
  setLocation: (location: Location) => void;
  locationData: Record<Location, LocationData>;
}

const LocationContext = createContext<LocationContextType | undefined>(undefined);

/** The exact Google Maps pin for places camp has used before. Others are looked up by address. */
const MAPS: Record<string, string> = {
  '9 Piper Rd, Lexington, MA 02421': 'https://www.google.com/maps/embed?pb=!1m18!1m12!1m3!1d2944.123456789!2d-71.2271715!3d42.4208445!2m3!1f0!2f0!3f0!3m2!1i1024!2i768!4f13.1!3m3!1m2!1s0x89e39da7cf60964d%3A0xb9185605b60e37d8!2sTemple%20Emunah!5e0!3m2!1sen!2sus!4v1692820800000!5m2!1sen!2sus',
  '755 Massachusetts Avenue, Lexington, MA 02420': 'https://www.google.com/maps/embed?pb=!1m18!1m12!1m3!1d5889.806471077892!2d-71.20957172382262!3d42.4297945306929!2m3!1f0!2f0!3f0!3m2!1i1024!2i768!4f13.1!3m3!1m2!1s0x89e39d9180f2a243%3A0xcb6c786189931c66!2sFollen%20Church!5e0!3m2!1sen!2sus!4v1768470391604!5m2!1sen!2sus',
  '1860 Washington St, Newton, MA 02466': 'https://www.google.com/maps/embed?pb=!1m18!1m12!1m3!1d3160.5309634794144!2d-71.24349952382687!3d42.33576543663596!2m3!1f0!2f0!3f0!3m2!1i1024!2i768!4f13.1!3m3!1m2!1s0x89e3789ce4b32ab9%3A0x592d306c4d44fe37!2sHebrew%20College!5e1!3m2!1sen!2sus!4v1766546337890!5m2!1sen!2sus',
  '141 Boston Post Rd, Wayland, MA 01778': 'https://www.google.com/maps/embed?pb=!1m18!1m12!1m3!1d3159.317477380504!2d-71.34912842382583!3d42.35990583511107!2m3!1f0!2f0!3f0!3m2!1i1024!2i768!4f13.1!3m3!1m2!1s0x89e385a89cc2a215%3A0xb42b711833c755b9!2s141%20Boston%20Post%20Rd%2C%20Wayland%2C%20MA%2001778!5e1!3m2!1sen!2sus!4v1766546376182!5m2!1sen!2sus',
};

function priceText(weeks: CampWeekSetting[], less = 0) {
  const prices = weeks.map((w) => w.price - less);
  const [low, high] = [Math.min(...prices), Math.max(...prices)];
  return low === high ? `$${low}` : `$${low} to $${high}`;
}

/** What the admin page's "Weeks & prices" says about a location. */
function fromSettings(location: Location): Pick<LocationData, 'weeks' | 'venues' | 'pricing' | 'formUrl'> {
  const weeks = weeksFor(location).map((w) => ({ ...w, label: weekLabel(w) }));
  const venues: LocationData['venues'] = [];
  for (const week of weeks) {
    const known = venues.find((v) => v.name === week.venue && v.address === week.address);
    if (known) known.weeks.push(week);
    else venues.push({ name: week.venue, address: week.address, weeks: [week], mapUrl: MAPS[week.address] ?? `https://www.google.com/maps?q=${encodeURIComponent(`${week.venue}, ${week.address}`)}&output=embed` });
  }
  // Before this summer's weeks and prices are added, last summer's prices are the best guide.
  const all = settings.camps.weeks.filter((w) => w.location === location && w.price > 0);
  const latest = all.reduce((year, w) => (w.start > year ? w.start : year), '').slice(0, 4);
  const decided = weeks.filter((w) => w.price > 0);
  const priced = decided.length ? decided : all.filter((w) => w.start.startsWith(latest));
  return {
    weeks,
    venues,
    pricing: { deposit: DEPOSIT_DOLLARS, fullText: priced.length ? priceText(priced) : 'To be announced', restText: priced.length ? priceText(priced, DEPOSIT_DOLLARS) : 'the rest' },
    formUrl: formEmbedUrl(location),
  };
}

export function LocationProvider({ children }: { children: ReactNode }) {
  const [currentLocation, setCurrentLocation] = useState<Location>('lexington');

  const locationData: Record<Location, LocationData> = {
    lexington: {
      name: 'Lexington',
      fullName: 'Lexington A Cappella Camp',
      heroTitle: 'Lexington A Cappella Workshop',
      heroSubtitle: 'Join us for a week of learning, music, and fun!',
      phone: '(781) 357-7819',
      colors: {
        primary: 'from-blue-custom via-indigo-custom to-teal-custom',
        accent: 'text-sky-custom',
        gradient: 'bg-gradient-to-r from-blue-600 to-indigo-600',
      },
      ...fromSettings('lexington'),
    },
    'newton-wellesley': {
      name: 'Newton',
      fullName: 'Newton A Cappella Camp',
      heroTitle: 'Newton A Cappella Workshop',
      heroSubtitle: 'Join us for a week of learning, music, and fun!',
      phone: '(781) 879-4539',
      colors: {
        primary: 'from-emerald-600 via-green-500 to-teal-400',
        accent: 'text-emerald-400',
        gradient: 'bg-gradient-to-r from-emerald-600 to-green-600',
      },
      ...fromSettings('newton-wellesley'),
    },
    wayland: {
      name: 'Wayland',
      fullName: 'Wayland A Cappella Camp',
      heroTitle: 'Wayland A Cappella Workshop',
      heroSubtitle: 'Join us for a week of learning, music, and fun!',
      phone: '(781) 879-4539',
      colors: {
        primary: 'from-purple-500 via-violet-500 to-fuchsia-400',
        accent: 'text-violet-400',
        gradient: 'bg-gradient-to-r from-purple-600 to-violet-600',
      },
      ...fromSettings('wayland'),
    },
  };

  const setLocation = (location: Location) => {
    setCurrentLocation(location);
    localStorage.setItem('acapella-location', location);
  };

  // Load saved location on mount and apply theme
  useEffect(() => {
    const saved = localStorage.getItem('acapella-location') as Location;
    // Newton is only reached from its own pages, so it isn't restored.
    if (saved === 'lexington' || (saved === 'wayland' && isShown('wayland'))) {
      setCurrentLocation(saved);
    }
  }, []);

  // Apply location-based CSS class to body
  useEffect(() => {
    // Remove any existing location classes
    document.body.classList.remove('location-lexington', 'location-newton-wellesley', 'location-wayland');
    // Add the current location class
    document.body.classList.add(`location-${currentLocation}`);
    
    return () => {
      document.body.classList.remove('location-lexington', 'location-newton-wellesley', 'location-wayland');
    };
  }, [currentLocation]);

  return (
    <LocationContext.Provider value={{ 
      currentLocation, 
      setLocation, 
      locationData 
    }}>
      <div data-location-provider>
        {children}
      </div>
    </LocationContext.Provider>
  );
}

export function useLocation() {
  const context = useContext(LocationContext);
  if (context === undefined) {
    throw new Error('useLocation must be used within a LocationProvider');
  }
  return context;
}
