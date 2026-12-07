/**
 * R13.4 (A629): the seat this client plays. Once a match starts every seat is re-keyed (`rekeySeats`) and the own
 * seat's id arrives only in its private view's `seatId` (the one `priv` this client receives); in the lobby the
 * players map is keyed by the session id.
 */
export interface SeatSource {
  sessionId: string;
  state?: unknown;
}

interface SeatsLike {
  players?: { forEach(cb: (p: { priv?: { seatId?: string } }) => void): void };
}

export function selfSeatId(room: SeatSource): string {
  let id = '';
  (room.state as SeatsLike | undefined)?.players?.forEach((p) => {
    if (id === '' && p.priv?.seatId) id = p.priv.seatId;
  });
  return id || room.sessionId;
}
