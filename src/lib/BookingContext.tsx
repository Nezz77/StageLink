import { useBackendAccount } from './BackendAccountContext'
import { initialBooking } from './booking'
import { initialReminders } from './reminders'
import { clearAttachments } from './chatAttachments'
import { useDashboard } from './DashboardContext'
import { maskAccount } from './community'
import { catalogFor } from './catalog'
import type { BookingOptions } from './pipeline'
import {
  createContext,
  useCallback,
  useEffect,
  useContext,
  useRef,
  useState,
  type ReactNode,
} from "react"
import type { BookingAction, BookingRole, BookingState } from "./booking"
import {
  initialPipeline,
  bookingService,
  reducePipeline,
  type PipelineAction,
  type PipelineState,
} from "./pipeline"

const BookingContext = createContext<{
  booking: BookingState
  actor: BookingRole
  act: (action: BookingAction) => boolean
  state: PipelineState
  options: BookingOptions
  now: Date
  dispatch: (action: PipelineAction) => boolean
  getBooking: (id: string) => import('./pipeline').RecordBooking | undefined
} | null>(null)

export function BookingProvider({
  actor,
  children,
}: {
  actor: BookingRole
  children: ReactNode
}) {
  const { state: dashboard, dispatch: dashboardDispatch } = useDashboard()
  const { connected } = useBackendAccount()
  const payoutDestinations: BookingOptions['payoutDestinations'] = {}; for (const role of ['artist','renter'] as const) { const account=dashboard.payoutAccounts[role]; if(account.status==='verified') payoutDestinations[role]={id:JSON.stringify(account),label:maskAccount(account)} }
  const baseOptions: BookingOptions = { disputes: dashboard.cases, payoutDestinations, availability: dashboard.availability, catalog: catalogFor(dashboard), organizer: dashboard.profiles.customer.name }
  // Each page load starts a fresh demo. This provider stays mounted through
  // navigation and role switches; old browser-stored events are never restored.
  const [state, setState] = useState<PipelineState>(() => connected ? {
    reminders: initialReminders(), messageDrafts: {}, notifications: [], bookings: [],
    drafts: [], messages: [], read: {}, readMessageIds: {},
  } : initialPipeline())
  useEffect(() => () => clearAttachments(), [])
  const [clock, setClock] = useState(() => new Date())
  useEffect(() => { const timer = setInterval(() => setClock(new Date()), 10000); return () => clearInterval(timer) }, [])
  const options: BookingOptions = { ...baseOptions, stock: state.stock }
  const current = useRef(state)
  const dispatch = useCallback(
    (action: PipelineAction) => {
      if (connected) return false
      if ((action.type === 'settle' || action.type === 'legacy') && action.action.type === 'release') {
      const record = current.current.bookings.find(record => record.id === (action.type === 'legacy' ? 'BK-2901' : action.id))
      if (!record || dashboard.payoutAccounts[bookingService(record).role].status !== 'verified') return false
    }
    const next = reducePipeline(current.current, action, actor, new Date().toISOString(), false, { ...baseOptions, stock: current.current.stock })
      if (next === current.current) return false
      if (action.type === 'arbitration' && next.bookings.find(r=>r.id===action.id)?.arbitration?.status==='settled') {
        const award=next.bookings.find(r=>r.id===action.id)!.arbitration!
        if (!dashboardDispatch({type:'decide_case',id:award.caseId,status:'resolved',reason:`Arbitration settled in demo: refund ${award.refundCents/100} USD; provider payout ${award.payoutCents/100} USD; StageLink fee ${award.feeCents/100} USD. ${award.reason}`})) return false
      }
      current.current = next
      setState(next)
      setClock(new Date())
      return true
    },
    [actor, dashboard, connected],
  )
  const act = useCallback(
    (action: BookingAction) => dispatch({ type: "legacy", action }),
    [dispatch],
  )
  return (
    <BookingContext.Provider
      value={{
        booking: state.bookings.find((record) => record.id === "BK-2901")?.ledger ?? { ...initialBooking, quoteCents: 0 },
        actor,
        act,
        state,
        options,
        now: clock,
        dispatch,
        getBooking: (id: string) => current.current.bookings.find(record => record.id === id),
      }}
    >
      {children}
    </BookingContext.Provider>
  )
}
export function useBooking() {
  const context = useContext(BookingContext)
  if (!context) throw new Error("useBooking must be inside BookingProvider")
  return context
}
