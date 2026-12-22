/** Simple mode's home page: where I am going, and one line under each big button. */
import { $, setText, state } from "./room-state.js?v=21";
import { travelOf } from "./routes-view.js?v=21";

/** "1 h 5 min" as whole words. */
function inWords(time) {
  const word = (n, name) => (Number(n) ? `${n} ${name}${n === "1" ? "" : "s"}` : "");
  return time
    .replace(/(\d+) h/, (_, n) => word(n, "hour"))
    .replace(/(\d+) min/, (_, n) => word(n, "minute"))
    .trim();
}

function tripText() {
  if (!state.meetingSpot) return "Choose where to meet, or wait for your friends to choose.";
  const trip = travelOf(state.members[state.myPeerId]);
  if (trip?.here) return "You have arrived";
  if (trip) return `${inWords(trip.time)} from you`;
  return state.isSharing ? "Finding where you are…" : "Turn on your location to see how far it is.";
}

function callText(inCall) {
  if (inCall.some((m) => m.id === state.myPeerId)) return "You are talking now";
  if (inCall.length === 0) return "Free voice call";
  return inCall.length === 1 ? `${inCall[0].name} is talking now` : `${inCall.length} friends are talking now`;
}

export function renderHome() {
  const spot = state.meetingSpot;
  const people = Object.values(state.members);
  setText("homeLead", spot ? "You are going to" : `Hello, ${state.myName}`);
  setText("homeTrip", tripText());
  setText("homeCall", callText(people.filter((m) => m.inCall)));
  $("homeWayLink").classList.toggle("hidden", !spot);
  $("homePinBtn").classList.toggle("hidden", Boolean(spot));
  $("homeShareRow").classList.toggle("hidden", state.isSharing);
  $("homeInviteBtn").classList.toggle("hidden", people.length > 1);
}
