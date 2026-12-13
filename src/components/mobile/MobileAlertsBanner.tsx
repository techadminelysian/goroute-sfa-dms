import React from 'react';
import { useAppStore } from '../../data/store';
import { User, WorkflowNotification } from '../../types';
import {
  Bell,
  XCircle,
  Edit3,
  CheckCircle2,
  X,
  Warehouse,
  MapPin,
  Phone,
  Coins,
} from 'lucide-react';

interface MobileAlertsBannerProps {
  activeAgent?: User | null;
}

export const MobileAlertsBanner: React.FC<MobileAlertsBannerProps> = ({ activeAgent }) => {
  const {
    workflowNotifications = [],
    markNotificationAsRead,
  } = useAppStore();

  const effectiveRole = activeAgent?.role || 'COMMISSION_AGENT';

  // Filter alerts for the active field user (role + optional strict target_user_id)
  const agentAlerts = workflowNotifications.filter((n: WorkflowNotification) => {
    if (n.target_user_id && activeAgent?.id && n.target_user_id !== activeAgent.id) {
      return false;
    }
    if (n.target_roles && n.target_roles.length > 0) {
      if (!n.target_roles.includes(effectiveRole) && !n.target_roles.includes('ALL')) {
        return false;
      }
    }
    return !n.is_read;
  });

  if (agentAlerts.length === 0) return null;

  return (
    <div className="space-y-2 mb-2">
      {agentAlerts.slice(0, 4).map((alert) => {
        const isCancelled = alert.type === 'ORDER_CANCELLED_CREDIT_LIMIT';
        const isAmended = alert.type === 'ORDER_AMENDED_PARTIAL_APPROVAL';
        const isPickupReady = alert.type === 'READY_FOR_PICKUP';
        const isRemittanceVerified = alert.type === 'REMITTANCE_VERIFIED';
        const isVerified = alert.type === 'ORDER_VERIFIED_LOCKED' || alert.type === 'VERIFIED_PARALLEL_ALERT';

        return (
          <div
            key={alert.id}
            className={`p-3 rounded-2xl border flex items-start justify-between gap-3 text-xs shadow-lg transition-all animate-fadeIn ${
              isCancelled
                ? 'bg-rose-950/80 border-rose-500 text-rose-200 shadow-rose-950/40'
                : isAmended
                ? 'bg-amber-950/80 border-amber-500 text-amber-200 shadow-amber-950/40'
                : isPickupReady
                ? 'bg-cyan-950/80 border-cyan-500 text-cyan-100 shadow-cyan-950/40'
                : isRemittanceVerified
                ? 'bg-emerald-950/80 border-emerald-500 text-emerald-100 shadow-emerald-950/40'
                : 'bg-emerald-950/80 border-emerald-500 text-emerald-200'
            }`}
          >
            <div className="flex items-start gap-2.5 min-w-0">
              <div className="mt-0.5 shrink-0">
                {isCancelled && <XCircle size={16} className="text-rose-400" />}
                {isAmended && <Edit3 size={16} className="text-amber-400" />}
                {isPickupReady && <Warehouse size={16} className="text-cyan-400" />}
                {isRemittanceVerified && <Coins size={16} className="text-emerald-400" />}
                {isVerified && <CheckCircle2 size={16} className="text-emerald-400" />}
                {!isCancelled && !isAmended && !isPickupReady && !isRemittanceVerified && !isVerified && (
                  <Bell size={16} className="text-blue-400" />
                )}
              </div>

              <div className="min-w-0">
                <div className="font-bold flex items-center gap-1.5 text-[11px] flex-wrap">
                  <span>{alert.title}</span>
                  <span className="text-[9px] font-mono opacity-60">
                    {new Date(alert.timestamp || alert.created_at || Date.now()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </span>
                </div>
                <p className="text-[10px] mt-0.5 leading-tight opacity-90">{alert.message}</p>

                {isPickupReady && alert.dispatch_point_name && (
                  <div className="mt-1.5 p-2 rounded-xl bg-slate-950/70 border border-cyan-500/30 space-y-0.5 text-[10px]">
                    <div className="font-bold text-cyan-300 flex items-center gap-1">
                      <Warehouse size={11} /> Pickup Depot: {alert.dispatch_point_name}
                    </div>
                    {alert.dispatch_point_address && (
                      <div className="text-slate-300 flex items-start gap-1">
                        <MapPin size={10} className="shrink-0 mt-0.5 text-cyan-400" />
                        <span>{alert.dispatch_point_address}</span>
                      </div>
                    )}
                    {alert.dispatch_point_phone && (
                      <div className="text-slate-300 font-mono flex items-center gap-1">
                        <Phone size={10} className="text-cyan-400" />
                        <span>{alert.dispatch_point_phone}</span>
                      </div>
                    )}
                  </div>
                )}

                {alert.order_number && (
                  <div className="text-[9px] font-mono mt-1 opacity-75">
                    Order: {alert.order_number}
                  </div>
                )}
              </div>
            </div>

            <button
              onClick={() => markNotificationAsRead(alert.id)}
              className="p-1 rounded-lg hover:bg-black/30 text-slate-400 hover:text-white shrink-0"
              title="Dismiss alert"
            >
              <X size={14} />
            </button>
          </div>
        );
      })}
    </div>
  );
};

