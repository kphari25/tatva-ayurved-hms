import React from 'react';
import { STATUS_LABELS } from '../lib/payments';

const LOOK = {
  paid: 'bg-green-100 text-green-800',
  partial: 'bg-amber-100 text-amber-800',
  unpaid: 'bg-red-100 text-red-800',
  cancelled: 'bg-gray-200 text-gray-600',
};

const StatusBadge = ({ status }) => (
  <span className={`inline-block px-3 py-1 rounded-full text-xs font-semibold whitespace-nowrap ${LOOK[status]}`}>
    {STATUS_LABELS[status]}
  </span>
);

export default StatusBadge;
