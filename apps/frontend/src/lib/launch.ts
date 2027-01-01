/**
 * The hangar and the run draw the same ship, one after the other. The run says here where its ship
 * is in the window, so that the hangar's ship flies to that place, and the hangar says when it is there.
 */
export const launch = {
  /** How much of the run's ship shows: 0 while the hangar still draws it, 1 from then on. */
  shown: 1,
  /** Middle and size of the run's ship, in CSS pixels. */
  x: 0,
  y: 0,
  size: 0,
};
