export function poolSource(position) {
  switch (position?.source) {
    case "LIVE": return "Live estimate";
    case "LOCKED": return "Locked month";
    case "INCOMPLETE": return "Incomplete closing record";
    default: return position ? "Latest Calculated" : "Unavailable";
  }
}
