import { bookingsOf, needsTherapyRoom, overlapping, roomsFor, slotOf, spanLabel } from '../lib/therapyAvailability';

const TherapyRoomSelect = ({ fields, day, excludeId, onChange }) => {
  const slot = slotOf(fields);
  const rooms = roomsFor(fields);
  const bookings = bookingsOf(day.appointments, day.now).filter(b => b.id !== excludeId);
  return (
    <div>
      <label className="block text-sm font-medium text-gray-700 mb-1">🚪 {needsTherapyRoom(fields) ? 'Therapy Room' : 'Room'}</label>
      <select
        value={fields.therapyRoom || ''}
        onChange={(e) => onChange(e.target.value)}
        className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
      >
        <option value="">— No Room —</option>
        {rooms.map(room => {
          const clash = day.loaded && slot ? overlapping(bookings.filter(b => b.therapy_room === room.name), slot.start, slot.end)[0] : null;
          return (
            <option key={room.name} value={room.name} disabled={!!clash && fields.therapyRoom !== room.name}>
              {room.name}{clash ? ` — booked ${spanLabel(clash)}` : day.loaded && slot ? ' — free' : ''}
            </option>
          );
        })}
      </select>
      {day.loaded && bookings.some(b => rooms.some(r => r.name === b.therapy_room)) && (
        <div className="mt-1 text-xs text-gray-500">
          {rooms.map(room => {
            const mine = bookings.filter(b => b.therapy_room === room.name);
            return <p key={room.name}>{room.name}: {mine.length ? `booked ${mine.map(spanLabel).join(', ')}` : 'free all day'}</p>;
          })}
        </div>
      )}
    </div>
  );
};

export default TherapyRoomSelect;
