import { useCallback, useEffect, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent } from 'react';
import { motion, AnimatePresence, useScroll, useTransform, useMotionValueEvent } from 'motion/react';
import ConnectedPublicCatalog from './ConnectedPublicCatalog';
import PublicEquipmentReferences from './PublicEquipmentReferences';
import ConnectedMarketplace from './ConnectedMarketplace';
import type { CatalogItem, CatalogKind } from '../lib/connectedMarketplace';
import { Icon } from './Icons';
import { SwitchMode } from './SwitchMode';
import { FaFire } from 'react-icons/fa';
import { MdFavorite } from 'react-icons/md';
import { MorphingDiscoveryBar, type Category } from './watermelon/morphing-discovery-bar';
import MusicNoteField from './MusicNoteField';
import { useMotionEnvironment } from '../lib/useMotionEnvironment';
import { configuredSmsApiOrigin, smsPreferencesPath } from '../lib/smsPreferences';

const DISCOVERY_CATEGORIES: Category[] = [
  {
    id: 'popular',
    label: 'Popular',
    icon: <FaFire size={20} className="fill-current" />,
    activeColor: '#F9EBEF',
    activeTextColor: '#FF3B30',
  },
  {
    id: 'favorites',
    label: 'Favorites',
    icon: <MdFavorite size={20} className="fill-current" />,
    activeColor: '#F9EBEF',
    activeTextColor: '#FD2649',
  },
];

export default function LandingPage({ onAuth, isDark, onThemeChange, isSplashLogoTransition, showHeaderLogo, onBackgroundReady, onReturnToDashboard, onPublicBooking, onOpenFavorites, showFavorites, onCloseFavorites }: {
  onAuth: (type: 'login' | 'register_customer' | 'register_artist' | 'register_renter') => void;
  isDark: boolean;
  onThemeChange: (isDark: boolean, event: ReactMouseEvent<HTMLButtonElement>) => void;
  isSplashLogoTransition: boolean;
  showHeaderLogo: boolean;
  onBackgroundReady: () => void;
  onReturnToDashboard?: () => void;
  onPublicBooking: (item: CatalogItem) => void;
  onOpenFavorites: () => void;
  showFavorites: boolean;
  onCloseFavorites: () => void;
}) {
  const [landingTab, setActiveTab] = useState<'home' | 'browse' | 'rent' | 'references' | 'search'>('home');
  const activeTab = showFavorites ? 'favorites' : landingTab;
  const [searchQuery, setSearchQuery] = useState('');
  const [isHeroVideoPlaying, setIsHeroVideoPlaying] = useState(false);
  const heroVideoRef = useRef<HTMLVideoElement>(null);

  const startHeroVideo = useCallback(() => {
    const video = heroVideoRef.current;
    if (!video || document.visibilityState !== 'visible') return;

    video.muted = true;
    void video.play().catch(error => {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      onBackgroundReady();
      if (error instanceof DOMException && error.name === 'NotAllowedError') return;
      console.error('Unable to play the landing background video.', error);
    });
  }, [onBackgroundReady]);

  useEffect(() => {
    const video = heroVideoRef.current;
    if (!video) return;

    if (activeTab !== 'home') {
      video.pause();
      return;
    }

    video.muted = true;
    video.defaultMuted = true;
    video.addEventListener('canplay', startHeroVideo);
    document.addEventListener('visibilitychange', startHeroVideo);
    startHeroVideo();

    return () => {
      video.removeEventListener('canplay', startHeroVideo);
      document.removeEventListener('visibilitychange', startHeroVideo);
    };
  }, [activeTab, startHeroVideo]);

  const { scrollY } = useScroll();
  const { reducedMotion } = useMotionEnvironment();
  const [headlineRevealed, setHeadlineRevealed] = useState(false);
  useMotionValueEvent(scrollY, 'change', value => { if (activeTab === 'home' && value >= 140) setHeadlineRevealed(true); });
  useEffect(() => { setHeadlineRevealed(activeTab === 'home' && (Boolean(reducedMotion) || scrollY.get() >= 140)); }, [activeTab, reducedMotion, scrollY]);
  // Reveal on the first small scroll, with no initial dead zone.
  const textOpacity = useTransform(scrollY, [0, 140], [0, 1]);
  const textY = useTransform(scrollY, [0, 140], [24, 0]);
  const videoOpacity = useTransform(scrollY, [140, 720], [1, 0]);

  const navigate = (tab: 'home' | 'browse' | 'rent' | 'references' | 'search', query = '') => {
    if (showFavorites) onCloseFavorites();
    setSearchQuery(query);
    setActiveTab(tab);
    window.scrollTo({ top: 0, behavior: 'instant' });
  };
  const browsePublished = (kind: CatalogKind, query = '') => navigate(kind === 'gig' ? 'browse' : 'rent', query);

  const heroContainer = {
    hidden: { opacity: 0 },
    show: {
      opacity: 1,
      transition: {
        staggerChildren: 0.15,
        delayChildren: 0.3
      }
    }
  };

  const heroItem = {
    hidden: { opacity: 0, y: 30 },
    show: { opacity: 1, y: 0, transition: { duration: 0.8, ease: [0.16, 1, 0.3, 1] } }
  };

  return (
    <div className={`landing-page min-h-screen relative bg-[#07090f]${headlineRevealed && activeTab === 'home' ? ' has-music-field' : ''}`}>
      {headlineRevealed && activeTab === 'home' && <MusicNoteField isDark={isDark} />}
      {/* Fixed Background Video */}
      <motion.div
        aria-hidden="true"
        style={{ opacity: videoOpacity }}
        className={`fixed inset-0 z-[-2] h-screen w-full overflow-hidden ${activeTab === 'home' ? 'visible' : 'invisible'}`}
      >
          <video
            ref={heroVideoRef}
            autoPlay
            loop
            muted
            playsInline
            preload="auto"
            poster="/stagelink-landing-frame.webp"
            className="absolute top-0 left-0 w-full h-full object-cover opacity-60"
            src="/stagelink-landing-loop.mp4"
            onPlaying={() => {
              setIsHeroVideoPlaying(true);
              onBackgroundReady();
            }}
            onPause={() => setIsHeroVideoPlaying(false)}
            onError={event => {
              onBackgroundReady();
              const video = event.currentTarget;
              console.error('Unable to load the landing background video.', {
                code: video.error?.code,
                message: video.error?.message,
              });
            }}
          />
          {!isHeroVideoPlaying && (
            <button
              type="button"
              onClick={startHeroVideo}
              className="absolute left-1/2 top-1/2 z-10 inline-flex -translate-x-1/2 -translate-y-1/2 items-center gap-2 rounded-full border border-white/20 bg-black/60 px-5 py-3 text-sm font-medium text-white shadow-lg backdrop-blur transition-colors hover:bg-black/80 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
            >
              <Icon.Play className="h-4 w-4" />
              Play background video
            </button>
          )}
          {/* Gradient overlay to blend the bottom of the video into the background color */}
        <div className="landing-video-overlay pointer-events-none absolute inset-0 bg-gradient-to-b from-transparent via-[#07090f]/50 to-[#07090f]"></div>
      </motion.div>

      {/* Nav */}
      <motion.nav
        className="landing-nav sticky top-0 z-50"
        initial={isSplashLogoTransition ? false : { y: -100, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ duration: 0.8, ease: [0.16, 1, 0.3, 1] }}
      >
        <div className="landing-nav-shell">
          <a href="#" className="landing-nav-brand" aria-label="StageLink home" onClick={event => { event.preventDefault(); navigate('home'); }}>
            {showHeaderLogo && (
              // Mount the shared logo when the splash exits so Motion transfers it at the reveal.
              <motion.img layoutId="stagelink-logo" src="/stagelink-loading-logo.webp" width={768} height={512} alt="StageLink" className="h-10 w-auto object-contain" transition={{ layout: { type: 'spring', stiffness: 52, damping: 19, mass: 1.25 } }} style={{ filter: 'drop-shadow(0 0 8px rgba(124,58,237,0.4))' }} />
            )}
          </a>
          <div className="landing-nav-center">
            <div className="landing-nav-links" aria-label="Main navigation">
              {([
                { id: 'home', label: 'How It Works' },
                { id: 'browse', label: 'Browse Artists' },
                { id: 'rent', label: 'Rent Equipment' },
              ] as const).map(item => (
                <button key={item.id} type="button" onClick={() => navigate(item.id)} aria-current={activeTab === item.id ? 'page' : undefined} className={`landing-nav-link ${activeTab === item.id ? 'is-active' : ''}`}>
                  {activeTab === item.id && <motion.span layoutId="landing-nav-active" className="landing-nav-active" transition={{ type: 'spring', stiffness: 380, damping: 32 }} />}
                  <span>{item.label}</span>
                </button>
              ))}
            </div>
          </div>
          <div className="landing-nav-actions">
            <div className="landing-theme-control">
            <SwitchMode
              width={64}
              height={32}
              isDark={isDark}
              onChange={onThemeChange}
              darkColor="#111"
              lightColor="#F9F9F9"
              knobDarkColor="#1C1C1C"
              knobLightColor="#F3F3F7"
              borderDarkColor="#444"
              borderLightColor="#DDD"
            />
            </div>
            <button className="landing-nav-cta" onClick={onReturnToDashboard ?? (() => onAuth('login'))}>
              <span>{onReturnToDashboard ? 'Back to dashboard' : 'Log in'}</span>
              <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M7 17 17 7M7 7h10v10" /></svg>
            </button>
          </div>
        </div>
      </motion.nav>

      <AnimatePresence mode="wait">
        {activeTab === 'home' && (
          <motion.div
            key="home"
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            transition={{ duration: 0.5 }}
          >
            {/* Hero — Scroll Linked Animation */}
            <div className="relative h-[150vh] w-full z-10">
              <div className="sticky top-0 h-screen w-full flex items-center justify-center overflow-hidden">
                <div className="absolute inset-0 overflow-hidden pointer-events-none z-0">
                  <div style={{ position: 'absolute', top: '10%', left: '15%', width: 300, height: 300, borderRadius: '50%', background: 'radial-gradient(circle, rgba(124,58,237,0.15), transparent 70%)', filter: 'blur(40px)' }} />
                  <div style={{ position: 'absolute', bottom: '10%', right: '15%', width: 200, height: 200, borderRadius: '50%', background: 'radial-gradient(circle, rgba(245,158,11,0.12), transparent 70%)', filter: 'blur(40px)' }} />
                </div>
                <motion.div
                  className="max-w-4xl mx-auto relative z-10 text-center px-6"
                  style={{ opacity: reducedMotion ? 1 : textOpacity, y: reducedMotion ? 0 : textY }}
                >
                  <h1 className="font-display text-5xl md:text-7xl font-black text-white mb-6 leading-tight drop-shadow-2xl">
                    Book the Perfect <span className="gradient-text">Performance</span><br />for Any Event
                  </h1>
                  <p className="text-slate-300 text-lg md:text-xl mb-10 max-w-2xl mx-auto leading-relaxed drop-shadow-lg font-medium">
                    Connect world-class performing artists with audiences that deserve them &#8212; rent premium event equipment, and create unforgettable live experiences.
                  </p>
                  <div className="flex justify-center mb-12">
                    <MorphingDiscoveryBar categories={DISCOVERY_CATEGORIES}
                      onSearch={query => navigate('search', query)}
                      onCategory={id => {
                        if (id === 'favorites') onOpenFavorites();
                        else browsePublished('gig');
                      }} />
                  </div>
                </motion.div>
              </div>
            </div>

            <ConnectedPublicCatalog view="home" onBrowse={browsePublished} onRequest={onPublicBooking} />

            {/* CTA Banner */}
            <section className="py-16 px-6 relative z-10 bg-[#07090f]">
              <div className="max-w-4xl mx-auto">
                <div className="card p-10 text-center relative overflow-hidden" style={{ background: 'linear-gradient(135deg, rgba(124,58,237,0.2), rgba(245,158,11,0.1))', borderColor: 'rgba(124,58,237,0.3)' }}>
                  <div style={{ position: 'absolute', top: '-40px', right: '-40px', width: 160, height: 160, borderRadius: '50%', background: 'rgba(124,58,237,0.1)', filter: 'blur(30px)' }} />
                  <img src="/stagelink-logo.png" alt="StageLink" className="w-32 h-auto object-contain mx-auto mb-4" />
                  <h2 className="font-display text-3xl font-bold text-white mb-3">Are You a Performer or Equipment Supplier?</h2>
                  <p className="text-slate-400 mb-8 max-w-lg mx-auto">List your services, set your own rates and manage bookings on StageLink.</p>
                  <div className="flex flex-col sm:flex-row gap-3 justify-center">
                    <button className="btn-primary flex items-center gap-2 justify-center" onClick={() => onAuth('register_artist')}>
                      <Icon.Mic className="w-4 h-4" />
                      Join as Artist
                    </button>
                    <button className="btn-ghost flex items-center gap-2 justify-center" onClick={() => onAuth('register_renter')}>
                      <Icon.Package className="w-4 h-4" />
                      Join as Equipment Renter
                    </button>
                  </div>
                </div>
              </div>
            </section>

            {/* Footer */}
            <footer style={{ borderTop: '1px solid var(--color-border)' }} className="py-8 px-6 relative z-10 bg-[#07090f]">
              <div className="max-w-7xl mx-auto flex flex-col md:flex-row items-center justify-between gap-4">
                <div className="flex items-center gap-2">
                  <img src="/stagelink-logo.png" alt="StageLink" className="h-8 w-auto object-contain" style={{ filter: 'drop-shadow(0 0 6px rgba(124,58,237,0.3))' }} />
                </div>
                <div className="text-xs text-slate-600">© 2026 StageLink Technologies, Inc. All rights reserved.</div>
                <div className="flex gap-5 text-xs text-slate-600">
                  <span className="cursor-pointer hover:text-slate-400">Privacy</span>
                  <span className="cursor-pointer hover:text-slate-400">Terms</span>
                  <span className="cursor-pointer hover:text-slate-400">Support</span>
                  {configuredSmsApiOrigin && <a href={smsPreferencesPath} className="text-slate-400 hover:text-slate-200">SMS preferences</a>}
                </div>
              </div>
            </footer>
          </motion.div>
        )}

        {activeTab === 'browse' && <ConnectedPublicCatalog key={'public-gig:' + searchQuery}
          view="gig" initialQuery={searchQuery} onBrowse={browsePublished} onRequest={onPublicBooking} />}

        {activeTab === 'rent' && <div key={'public-rental:' + searchQuery}>
          <ConnectedPublicCatalog view="rental" initialQuery={searchQuery} onBrowse={browsePublished} onRequest={onPublicBooking} />
          <div className="mx-auto max-w-7xl px-6 pb-12">
            <button type="button" className="btn-ghost" onClick={() => navigate('references', searchQuery)}>
              Browse equipment specifications
            </button>
          </div>
        </div>}

        {activeTab === 'references' && <PublicEquipmentReferences key="references" initialQuery={searchQuery}
          onBack={() => browsePublished('rental', searchQuery)} />}

        {activeTab === 'search' && <ConnectedPublicCatalog key="public-search" view="search"
          initialQuery={searchQuery} onBrowse={browsePublished} onRequest={onPublicBooking} />}

        {activeTab === 'favorites' && <ConnectedMarketplace key="public-favorites" view="saved"
          onBrowse={() => browsePublished('gig')} onViewBookings={() => onReturnToDashboard?.()} />}
      </AnimatePresence>
    </div>
  );
}
