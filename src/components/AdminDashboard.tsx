import { useEffect, useState, type ReactNode } from 'react';
import { BarChart3, ClipboardCheck, CreditCard, Cpu, BrainCircuit, MessageCircle, ShieldCheck, TriangleAlert, UsersRound } from 'lucide-react';
import DashboardShell from './DashboardShell';
import AdminPayments from './AdminPayments';
import ConnectedAdminPayments from './ConnectedAdminPayments';
import ConnectedMediaReview from './ConnectedMediaReview';
import AdminAIEngine from './AdminAIEngine';
import ConnectedAdminAI from './ConnectedAdminAI';
import ConnectedAdminDisputes from './ConnectedAdminDisputes';
import AdminAnalytics from './AdminAnalytics';
import ConnectedAdminAnalytics from './ConnectedAdminAnalytics';
import ConnectedCompletionReviews from './ConnectedCompletionReviews';
import ConnectedDepositClaimReview from './ConnectedDepositClaimReview';
import AdminReviewDesk from './AdminReviewDesk';
import ConnectedSupport from './ConnectedSupport';
import ConnectedVerification from './ConnectedVerification';
import ProviderProfileReview from './ProviderProfileReview';
import SystemControls from './SystemControls';
import ConnectedSystemControls from './ConnectedSystemControls';
import { requestDashboardNavigation } from './DashboardUI';
import { useDashboard } from '../lib/DashboardContext';
import { terminalCase } from '../lib/dashboard';
import { useBackendAccount } from '../lib/BackendAccountContext';

export default function AdminDashboard({ onGoToLanding, roleControl, paymentTarget, initialSupportCaseId }: {
  paymentTarget?: { id: string; key: number }; initialSupportCaseId?: string; onGoToLanding?: () => void; roleControl?: ReactNode;
}) {
  const { state } = useDashboard();
  const { account } = useBackendAccount();
  const [activeTab, setActiveTab] = useState(initialSupportCaseId ? 'support' : paymentTarget ? 'payments' : 'analytics');
  const [supportCaseId, setSupportCaseId] = useState(initialSupportCaseId);
  const [paymentId, setPaymentId] = useState(paymentTarget?.id);
  useEffect(() => { if (paymentTarget) { setPaymentId(paymentTarget.id); setActiveTab('payments'); } }, [paymentTarget]);
  const navigate = (tab: string) => requestDashboardNavigation(() => {
    if (tab !== 'support') setSupportCaseId(undefined);
    setActiveTab(tab);
  });
  const openPayment = (id: string) => requestDashboardNavigation(() => { setPaymentId(id); setActiveTab('payments'); });
  const pending = (kind: string) => state.cases.filter(item => item.kind === kind && !terminalCase(item)).length;
  const nav = [
    { id: 'payments', icon: CreditCard, label: 'Payments' }, { id: 'analytics', icon: BarChart3, label: 'Analytics' },
    { id: 'verification', icon: ShieldCheck, label: 'Verification', count: account?.activeRole === 'admin' ? undefined : pending('verification') },
    ...(account?.activeRole === 'admin' ? [
      { id: 'completion-review', icon: ClipboardCheck, label: 'Completion review' },
      { id: 'deposit-claims', icon: ClipboardCheck, label: 'Deposit claims' },
      { id: 'provider-reviews', icon: UsersRound, label: 'Provider profiles' },
      { id: 'media-review', icon: ClipboardCheck, label: 'Media review' },
      { id: 'payout-destinations', icon: CreditCard, label: 'Payout destinations' },
    ] : []),
    { id: 'disputes', icon: TriangleAlert, label: 'Disputes', count: account?.activeRole === 'admin' ? undefined : pending('disputes') },
    { id: 'ai-engine', icon: BrainCircuit, label: 'AI Engine' }, { id: 'system', icon: Cpu, label: 'System' },
    { id: 'support', icon: MessageCircle, label: 'Support', count: account?.activeRole === 'admin' ? undefined : pending('support') },
  ];
  return <DashboardShell controls={roleControl} role="admin" navItems={nav} activeTab={activeTab} onNavigate={navigate}
    connectedContent={(activeTab === 'support' || activeTab === 'verification') && account?.activeRole === 'admin'}
    onGoToLanding={() => requestDashboardNavigation(() => onGoToLanding?.())}>
    {activeTab === 'payments' && (account?.activeRole === 'admin'
      ? <ConnectedAdminPayments key={`${account.id}:${paymentTarget?.key}:${paymentId}`} initialBookingId={paymentId} />
      : <AdminPayments key={`${paymentTarget?.key}:${paymentId}`} initialBookingId={paymentId} />)}
    {activeTab === 'analytics' && (account?.activeRole === 'admin'
      ? <ConnectedAdminAnalytics key={account.id} onNavigate={navigate} />
      : <AdminAnalytics onNavigate={navigate} onPayment={openPayment} />)}
    {activeTab === 'verification' && (account?.activeRole === 'admin' ? <ConnectedVerification key={account.id} account={account} /> :
      <AdminReviewDesk key={activeTab} kind={activeTab} onPayment={openPayment} />)}
    {activeTab === 'support' && (account?.activeRole === 'admin' ? <ConnectedSupport key={account.id} account={account} initialCaseId={supportCaseId} /> :
      <AdminReviewDesk key={activeTab} kind={activeTab} onPayment={openPayment} />)}
    {activeTab === 'disputes' && (account?.activeRole === 'admin'
      ? <ConnectedAdminDisputes key={account.id} onPayment={openPayment} />
      : <AdminReviewDesk kind="disputes" onPayment={openPayment} />)}
    {activeTab === 'ai-engine' && (account?.activeRole === 'admin' ? <ConnectedAdminAI key={account.id} /> : <AdminAIEngine />)}
    {activeTab === 'system' && (account?.activeRole === 'admin' ? <ConnectedSystemControls key={account.id} /> : <SystemControls />)}
    {activeTab === 'completion-review' && account?.activeRole === 'admin' && <ConnectedCompletionReviews key={account.id} />}
    {activeTab === 'deposit-claims' && account?.activeRole === 'admin' && <ConnectedDepositClaimReview key={account.id} />}
    {activeTab === 'media-review' && account?.activeRole === 'admin' && <ConnectedMediaReview key={account.id} />}
    {activeTab === 'provider-reviews' && account?.activeRole === 'admin' && <ProviderProfileReview account={account} />}
    {activeTab === 'payout-destinations' && account?.activeRole === 'admin' && <ProviderProfileReview account={account} payout />}
  </DashboardShell>;
}
