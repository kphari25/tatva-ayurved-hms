import { Palmtree } from 'lucide-react';

const LeaveWarning = ({ warnings }) => (warnings.length ? (
  <div role="alert" className="flex items-start gap-2 bg-amber-50 border border-amber-300 text-amber-900 text-sm rounded-lg px-3 py-2">
    <Palmtree className="w-4 h-4 mt-0.5 shrink-0" />
    <div>{warnings.map(w => <p key={w}>{w}</p>)}</div>
  </div>
) : null);

export default LeaveWarning;
