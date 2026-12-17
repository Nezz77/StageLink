import EquipmentInspection from './EquipmentInspection';
import { useState, type ReactNode } from 'react';
import { ArrowUpRight, CalendarDays, Check, Clock3, CreditCard, Image, LayoutDashboard, MessageCircle, Music2, Package, Plus, Repeat, UserRound } from 'lucide-react';
import DashboardShell, { DashboardIntro, type DashboardNav } from './DashboardShell';
import { useBooking } from '../lib/BookingContext';
import { useDashboard } from '../lib/DashboardContext';
import { money, settlement } from '../lib/booking';
import { bookingService } from '../lib/pipeline';
import type { WorkspaceSection } from './BookingWorkspace';
import PayoutAccount from './PayoutAccount';
import AvailabilityEditor from './AvailabilityEditor';
import CasePortal from './CasePortal';
import ConnectedSupport from './ConnectedSupport';
import ConnectedVerification from './ConnectedVerification';
import ConnectedProviderOverview from './ConnectedProviderOverview';
import { Landmark, ShieldCheck, LifeBuoy } from 'lucide-react';
import ListingManager from './ListingManager';
import ConnectedRentalListings from './ConnectedRentalListings';
import ConnectedArtistGigs from './ConnectedArtistGigs';
import { useArtistAvatar } from './ArtistProfilePicture';
import ConnectedProviderCalendar from './ConnectedProviderCalendar';
import MemberProfile from './MemberProfile';
import PortfolioManager from './PortfolioManager';
import ConnectedPortfolioManager from './ConnectedPortfolioManager';
import ProviderFinances from './ProviderFinances';
import ConnectedProviderEarnings from './ConnectedProviderEarnings';
import ConnectedBookings from './ConnectedBookings';
import { useBackendAccount } from '../lib/BackendAccountContext';
import { Badge, Empty, Panel, SearchField, Stats, requestDashboardNavigation } from './DashboardUI';

export type ProviderDashboardProps = { onGoToLanding?: () => void; roleControl?: ReactNode; initialSupportCaseId?: string; onOpenWorkspace: (section?: WorkspaceSection, id?: string) => void };
export default function ProviderDashboard({ role, onGoToLanding, roleControl, onOpenWorkspace, initialSupportCaseId }: ProviderDashboardProps & { role: 'artist' | 'renter' }) {
  const { state } = useBooking(); const { state: dashboard } = useDashboard();
  const { connected, account } = useBackendAccount();
  const artistAvatar = useArtistAvatar(connected && role === 'artist' && account?.activeRole === 'artist' ? account.id : undefined);
  const [inspectionId, setInspectionId] = useState<string | null>(null);
  const [tab, setTab] = useState(initialSupportCaseId ? 'support' : 'overview'), [newListing, setNewListing] = useState(false), [search, setSearch] = useState(''), [rentalFilter, setRentalFilter] = useState('active');
  const [supportCaseId, setSupportCaseId] = useState(initialSupportCaseId);
  const [profileSection, setProfileSection] = useState<'contact' | 'provider'>('contact');
  const profile = dashboard.profiles[role], artist = role === 'artist';
  const bookings = state.bookings.filter(record => bookingService(record).role === role);
  const requests = bookings.filter(record => record.status === 'pending');
  const upcoming = bookings.filter(record => ['accepted', 'active'].includes(record.status)).sort((a, b) => `${a.date}${a.start}`.localeCompare(`${b.date}${b.start}`));
  const earnings = bookings.reduce((sum, record) => sum + settlement(record.ledger).paidOutCents, 0);
  const held = bookings.reduce((sum, record) => sum + settlement(record.ledger).heldCents, 0);
  const listings = dashboard.listings.filter(item => item.owner === role);
  const nav: DashboardNav[] = [
    { id: 'overview', icon: LayoutDashboard, label: 'Overview' }, { id: 'bookingdesk', icon: CalendarDays, label: 'Booking desk' },
    { id: 'requests', icon: Clock3, label: 'Requests', count: connected ? undefined : requests.length }, { id: 'messages', icon: MessageCircle, label: 'Messages' },
    { id: artist ? 'gigs' : 'inventory', icon: artist ? Music2 : Package, label: artist ? 'My Gigs' : 'Inventory' },
    ...(!artist ? [{ id: 'rentals', icon: Repeat, label: 'Active Rentals' }] : []), { id: 'calendar', icon: CalendarDays, label: 'Calendar' },
    ...(artist || connected ? [{ id: 'portfolio', icon: Image, label: 'Portfolio' }] : []), { id: 'earnings', icon: CreditCard, label: 'Earnings' }, { id: 'profile', icon: UserRound, label: 'Profile' },
    { id: 'payout', icon: Landmark, label: 'Payout account' }, { id: 'availability', icon: CalendarDays, label: 'Availability' }, { id: 'verification', icon: ShieldCheck, label: 'Verification' }, { id: 'support', icon: LifeBuoy, label: 'Help & disputes' },
  ];
  const navigate = (next: string, section: 'contact' | 'provider' = 'contact') => requestDashboardNavigation(() => {
    if (next !== 'support') setSupportCaseId(undefined);
    if (next === 'profile') setProfileSection(section);
    if (connected && (next === 'bookingdesk' || next === 'requests' || next === 'calendar')) { setTab(next); setNewListing(false); }
    else if (['bookingdesk', 'messages', 'requests', 'calendar'].includes(next)) onOpenWorkspace(next === 'bookingdesk' ? 'bookings' : next === 'messages' ? 'chat' : next as WorkspaceSection);
    else { setTab(next); setNewListing(false); }
  });
  const rentals = bookings.filter(record => ['accepted', 'active', 'completed'].includes(record.status) && (rentalFilter === 'all' || (rentalFilter === 'active' ? record.status !== 'completed' : record.status === 'completed')) && `${record.event} ${record.id}`.toLowerCase().includes(search.toLowerCase()));
  const showConnectedDesk = connected && account?.activeRole === role && (tab === 'bookingdesk' || tab === 'requests' || (role === 'renter' && tab === 'rentals'));
  const showConnectedInventory = connected && account?.activeRole === 'renter' && role === 'renter' && tab === 'inventory';
  const showConnectedGigs = connected && account?.activeRole === 'artist' && artist && tab === 'gigs';
  const showConnectedCalendar = connected && account?.activeRole === role && (tab === 'calendar' || tab === 'availability');
  const showConnectedPortfolio = connected && account?.activeRole === role && tab === 'portfolio';
  const showConnectedSupport = connected && account?.activeRole === role && tab === 'support';
  const showConnectedVerification = connected && account?.activeRole === role && tab === 'verification';
  const showConnectedOverview = connected && account?.activeRole === role && tab === 'overview';
  const showConnectedEarnings = connected && account?.activeRole === role && tab === 'earnings';
  return <DashboardShell role={role} avatarUrl={artistAvatar.url} controls={roleControl} navItems={nav} activeTab={tab} onNavigate={navigate} onGoToLanding={() => requestDashboardNavigation(() => onGoToLanding?.())} onOpenChat={() => navigate('messages')} connectedContent={showConnectedDesk || showConnectedInventory || showConnectedGigs || showConnectedCalendar || showConnectedPortfolio || showConnectedSupport || showConnectedVerification || showConnectedOverview || showConnectedEarnings || (connected && (tab === 'profile' || tab === 'payout'))}>
    {showConnectedOverview ? <ConnectedProviderOverview key={account.id + ':' + role} account={account} role={role} navigate={navigate}
      create={() => { setNewListing(true); setTab(artist ? 'gigs' : 'inventory'); }} /> :
      showConnectedDesk ? <ConnectedBookings key={account.id + ':' + tab} accountId={account.id} providerRole={role}
      heading={tab === 'rentals' ? 'Active rentals' : undefined} initialStatus={tab === 'requests' ? 'held' : tab === 'rentals' ? 'agreed' : ''} /> : showConnectedInventory
      ? <ConnectedRentalListings key={account.id} initiallyNew={newListing} /> : showConnectedGigs
      ? <ConnectedArtistGigs key={account.id} account={account} initiallyNew={newListing} onOpenArtistProfile={() => navigate('profile', 'provider')} /> : showConnectedCalendar
      ? <ConnectedProviderCalendar key={account.id + ':' + role} accountId={account.id} view={tab} onNavigate={navigate} /> : showConnectedPortfolio
      ? <ConnectedPortfolioManager key={account.id + ':' + role} kind={role} verified={account.emailVerified} /> : showConnectedSupport
      ? <ConnectedSupport key={account.id} account={account} initialCaseId={supportCaseId} onBookings={() => navigate('bookingdesk')} /> : showConnectedVerification
      ? <ConnectedVerification key={account.id + ':' + role} account={account} kind={role} /> : showConnectedEarnings
      ? <ConnectedProviderEarnings key={account.id + ':' + role} account={account} onPayoutAccount={() => navigate('payout')} />
      : connected && tab === 'profile' ? <MemberProfile /> : connected && tab === 'payout' ? <PayoutAccount />
      : <div className="mg-page">
      <p className="mg-session-note">Demo workspace · Changes and saved drafts stay in this tab until refresh.</p>
      {tab === 'overview' && <><DashboardIntro eyebrow={artist ? 'YOUR ARTIST STUDIO' : 'RENTAL OPERATIONS'} title={artist ? 'The stage is' : 'Behind the'} emphasis={artist ? `yours, ${profile.name.split(' ')[0]}.` : 'great nights.'} description={artist ? 'Your next set, your next booking, and the work behind the music.' : 'Your equipment and events, ready for the next production.'} action={<button className="btn-primary" onClick={() => { setNewListing(true); setTab(artist ? 'gigs' : 'inventory'); }}><Plus size={16} />{artist ? 'Create a gig' : 'Add equipment'}</button>} />
        <section className="mg-provider-hero"><div><span className="sl-eyebrow">{artist ? 'ON THE BILL / ARTIST' : 'BACKSTAGE / RENTAL PARTNER'}</span><h2>{profile.name}</h2><p>{profile.specialty} · {profile.city}</p><div className="mg-actions"><button className="btn-ghost" onClick={() => setTab('profile')}>Edit profile<ArrowUpRight size={16} /></button><button className="btn-ghost" onClick={() => navigate('calendar')}>View calendar<CalendarDays size={16} /></button></div></div><div className="mg-hero-symbol" aria-hidden="true">{artist ? (<div className="mg-cd-disk"><div className="mg-cd-art"><img src="https://images.unsplash.com/photo-1511192336575-5a79af67a629?w=400&h=400&fit=crop" alt="album art" /></div><div className="mg-cd-label"><div className="mg-cd-label-text"><span>ARIA<br />NOVA</span></div></div><div className="mg-cd-spindle" /><div className="mg-cd-shine" /></div>) : (<Package />)}</div></section>
        <Stats values={[{ label: 'Upcoming / active', value: upcoming.length }, { label: 'Requests to review', value: requests.length }, { label: 'Held by StageLink', value: money(held) }, { label: 'Transferred to you', value: money(earnings) }]} />
        <div className="mg-split"><Panel title="Next on your calendar" eyebrow="YOUR RUN OF SHOW" action={<button className="mg-text-link" onClick={() => onOpenWorkspace('bookings')}>All bookings ↗</button>}>{upcoming.length ? upcoming.slice(0, 4).map(record => <button className="mg-row mg-row-button" key={record.id} onClick={() => onOpenWorkspace('bookings', record.id)}><span className="mg-day"><strong>{new Date(`${record.date}T12:00:00`).getDate()}</strong><small>{new Date(`${record.date}T12:00:00`).toLocaleDateString('en-US', { month: 'short' })}</small></span><div><h3>{record.event}</h3><p>{record.start}–{record.end} · {record.venue}</p></div><Badge value={record.status} /><ArrowUpRight size={16} /></button>) : <Empty title="Room for your next booking.">Accepted requests appear here.</Empty>}</Panel>
        <Panel title="Waiting in the wings" eyebrow="REQUESTS & CATALOG">{requests.length ? requests.map(record => <article className="mg-request" key={record.id}><Badge value="pending">New request</Badge><h3>{record.event}</h3><p>{record.date} · {money(record.ledger.quoteCents)}</p><button className="btn-primary" onClick={() => onOpenWorkspace('requests', record.id)}>Review request<ArrowUpRight size={16} /></button></article>) : <p className="mg-muted"><Check size={16} /> You’re all caught up on booking requests.</p>}<div className="mg-rule" /><p className="mg-muted">{listings.filter(item => item.status === 'live').length} published listings · {listings.filter(item => item.status !== 'live').length} paused or servicing</p><button className="btn-ghost" onClick={() => setTab(artist ? 'gigs' : 'inventory')}>{artist ? 'Manage gigs' : 'Manage inventory'}</button></Panel></div>
      </>}
      {(tab === 'gigs' || tab === 'inventory') && <ListingManager owner={role} initiallyNew={newListing} />}
      {tab === 'payout' && <PayoutAccount />}
      {tab === 'availability' && <AvailabilityEditor />}
      {tab === 'verification' && <CasePortal mode="verification" />}
      {tab === 'support' && <CasePortal mode="support" />}
      {tab === 'portfolio' && <PortfolioManager />}
      {tab === 'profile' && <MemberProfile key={profileSection} initialSection={profileSection} artistAvatar={artistAvatar} />}
      {tab === 'earnings' && <ProviderFinances onPayment={id => onOpenWorkspace('payments', id)} />}
      {tab === 'rentals' && <><DashboardIntro eyebrow="EQUIPMENT / OUT IN THE WORLD" title="Keep every" emphasis="production moving." description="Track accepted rentals, coordinate handover and report completion from the linked booking." /><div className="mg-toolbar"><SearchField value={search} onChange={setSearch} label="Search rentals" /><label className="mg-filter">Rental status<select aria-label="Rental status" value={rentalFilter} onChange={event => setRentalFilter(event.target.value)}><option value="active">Upcoming & active</option><option value="completed">Completed</option><option value="all">All rentals</option></select></label></div>{inspectionId && bookings.find(r=>r.id===inspectionId) && <><button className="btn-ghost" onClick={()=>setInspectionId(null)}>Close inspection</button><EquipmentInspection key={inspectionId} record={bookings.find(r=>r.id===inspectionId)!} /></>}<Panel title="Your rental schedule">{rentals.length ? rentals.map(record => <article className="mg-row" key={record.id}><Package size={24} /><div><Badge value={record.status} /><h3>{record.event}</h3><p>{bookingService(record).name} · {record.date} · {record.start}–{record.end}</p><p>{record.venue}</p></div><strong>{money(record.ledger.quoteCents)}</strong><button className="btn-ghost" onClick={() => setInspectionId(record.id)}>Handover & return inspection</button><button className="btn-primary" onClick={() => onOpenWorkspace('bookings', record.id)}>Manage rental<ArrowUpRight size={15} /></button></article>) : <Empty title="No rentals match this view.">Accepted equipment bookings appear here.</Empty>}</Panel></>}
    </div>}
  </DashboardShell>;
}
