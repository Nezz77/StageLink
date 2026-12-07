import { useState, type ReactNode } from 'react';
import { ArrowLeft, CalendarDays, CreditCard, History, Inbox, MessageCircle, Ticket } from 'lucide-react';
import type { ApiAccount } from '../lib/apiSession';
import type { Enquiry } from '../lib/connectedEnquiries';
import type { WorkspaceSection } from './BookingWorkspace';
import ConnectedBookings, { BookingTargetDrawer } from './ConnectedBookings';
import ConnectedCustomerPaymentHistory from './ConnectedCustomerPaymentHistory';
import ConnectedMessages from './ConnectedMessages';
import ConnectedProviderCalendar from './ConnectedProviderCalendar';
import ConnectedProviderEarnings from './ConnectedProviderEarnings';
import DashboardShell, { type DashboardNav } from './DashboardShell';
import { requestDashboardNavigation } from './DashboardUI';
import PayoutAccount from './PayoutAccount';

type MemberRole = Exclude<ApiAccount['activeRole'], 'admin'>;
type Section = WorkspaceSection | 'availability' | 'payout';

export default function ConnectedBookingWorkspace({ account, role, initialSection = 'bookings', initialBookingId,
  initialEnquiry, onBack, onGoToLanding, roleControl }: {
  account: ApiAccount; role: MemberRole; initialSection?: WorkspaceSection; initialBookingId?: string;
  initialEnquiry?: Enquiry; onBack: () => void; onGoToLanding: () => void; roleControl?: ReactNode;
}) {
  const providerRole = role === 'customer' ? undefined : role;
  const [section, setSection] = useState<Section>(() => !providerRole && initialSection === 'requests' ? 'bookings' : initialSection);
  const [bookingTarget, setBookingTarget] = useState(initialBookingId);
  const [enquiryTarget, setEnquiryTarget] = useState(initialEnquiry);
  const [bookingRefresh, setBookingRefresh] = useState(0);
  const dashboardLabel = role === 'artist' ? 'Artist dashboard' : role === 'renter' ? 'Equipment dashboard' : 'Customer dashboard';
  const navItems: DashboardNav[] = [
    { id: 'dashboard', label: dashboardLabel, icon: ArrowLeft },
    { id: 'bookings', label: 'Booking desk', icon: Ticket },
    { id: 'calendar', label: 'Calendar', icon: CalendarDays },
    ...(providerRole ? [{ id: 'requests', label: 'Booking requests', icon: Inbox }] : []),
    { id: 'history', label: 'Booking history', icon: History },
    { id: 'payments', label: 'Payments', icon: CreditCard },
    { id: 'chat', label: 'Messages', icon: MessageCircle },
  ];

  function navigate(next: Section | 'dashboard') {
    if (section === next && !bookingTarget && !enquiryTarget) return;
    requestDashboardNavigation(() => {
      if (next === 'dashboard') {
        onBack();
        return;
      }
      setBookingTarget(undefined);
      setEnquiryTarget(undefined);
      setSection(next);
    });
  }
  const activeTab = section === 'availability' ? 'calendar' : section === 'payout' ? 'payments' : section;

  return <DashboardShell role={role} controls={roleControl} navItems={navItems} activeTab={activeTab} connectedContent
    onNavigate={next => navigate(next as Section | 'dashboard')}
    onGoToLanding={() => requestDashboardNavigation(onGoToLanding)} onOpenChat={() => navigate('chat')}>
    <div className="pw-workspace">
      <div className="pw-workspace-top">
        <button type="button" className="pw-text-button" onClick={() => navigate('dashboard')}>
          <ArrowLeft size={13} /> Back to {dashboardLabel}
        </button>
        <span>BOOK · PAY · CONNECT</span>
      </div>
      {section === 'chat' ? <ConnectedMessages key={bookingTarget ?? enquiryTarget?.id ?? 'inbox'} role={role} accountId={account.id}
        initialBookingId={bookingTarget} initialEnquiry={enquiryTarget} />
        : section === 'calendar' || section === 'availability'
          ? <ConnectedProviderCalendar accountId={account.id} view={section} onNavigate={navigate} role={role} onOpenBooking={setBookingTarget} />
        : section === 'payments'
          ? providerRole ? <ConnectedProviderEarnings account={account} onPayoutAccount={() => navigate('payout')} />
            : <ConnectedCustomerPaymentHistory onBookings={() => navigate('bookings')} />
        : section === 'payout' ? <PayoutAccount />
        : <ConnectedBookings key={section + ':' + bookingRefresh} accountId={account.id} providerRole={providerRole}
          initialStatus={section === 'requests' ? 'held' : ''} historyOnly={section === 'history'}
          heading={section === 'history' ? 'Booking history' : undefined} />}
      {bookingTarget && section !== 'chat' && <BookingTargetDrawer key={bookingTarget} bookingId={bookingTarget}
        accountId={account.id} providerRole={providerRole} startInPayments={section === 'payments'}
        onClose={() => setBookingTarget(undefined)} onUpdate={() => setBookingRefresh(current => current + 1)} />}
    </div>
  </DashboardShell>;
}
