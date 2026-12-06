export interface SeatAnchor {
  id: string;
  label: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  standBackward?: boolean;
  warmHands?: boolean;
}

export class SeatSystem {
  private readonly seats: SeatAnchor[] = [];

  public registerSeats(seats: readonly SeatAnchor[]): void {
    for (let i = 0; i < seats.length; i += 1) {
      this.seats.push(seats[i]);
    }
  }

  public registerSeat(seat: SeatAnchor): void {
    this.seats.push(seat);
  }

  public clear(): void {
    this.seats.length = 0;
  }

  public getSeatCount(): number {
    return this.seats.length;
  }

  public findNearestSeat(
    playerX: number,
    playerY: number,
    playerZ: number,
    maxDist = 1.9,
  ): SeatAnchor | null {
    const maxDistSq = maxDist * maxDist;
    let best: SeatAnchor | null = null;
    let bestDistSq = maxDistSq;

    for (let i = 0; i < this.seats.length; i += 1) {
      const seat = this.seats[i];
      const dx = seat.x - playerX;
      const dz = seat.z - playerZ;
      const distSq = dx * dx + dz * dz;
      if (distSq > bestDistSq) {
        continue;
      }
      const dy = Math.abs(seat.y - 0.48 - playerY);
      if (dy > 1.35) {
        continue;
      }
      bestDistSq = distSq;
      best = seat;
    }

    return best;
  }
}
