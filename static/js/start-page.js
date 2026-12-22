/** Start page: name, room time, auto leave and room code. Knows nothing about the room itself. */
import { savedName, wantsMemory } from "./device-memory.js?v=23";
import { isSimple, onModeChange } from "./mode.js?v=23";
import { isValidRoomCode } from "./sanitize.js?v=23";
import { $, setText } from "./room-state.js?v=23";
import { clockLabel, createTimePicker, durationLabel } from "./time-picker.js?v=23";

export const DAY_MINUTES = 24 * 60;
export const AUTO_LEAVE_TIMES = {
  presets: [
    { label: "15 min", minutes: 15 },
    { label: "30 min", minutes: 30 },
    { label: "1 hour", minutes: 60 },
  ],
  min: 2,
  max: DAY_MINUTES,
  name: "Auto leave",
};

/** Shows either when it happens or what is wrong with the typed time. */
export function showTimeHint(node, problem, text) {
  node.textContent = problem || text;
  node.classList.toggle("problem", Boolean(problem));
}

/**
 * onStart(options), onJoin(code, options) and onCheck(code) may throw an Error whose message is shown to
 * the user. Its roomGone is true when that room is over.
 */
export function createStartPage({ onStart, onJoin, onCheck }) {
  const views = ["nameView", "timeView", "codeView"].map($);
  const buttons = [$("primaryStartBtn"), $("secondaryStartBtn"), $("joinRoomBtn")];
  let linkCode = null; // the room of the invite link that was opened
  let isBusy = false;
  let roomMinutes = 240;
  let leaveMinutes = 60;

  const show = (id) => {
    views.forEach((v) => v.classList.toggle("hidden", v.id !== id));
    $("lobbyScreen").scrollTop = 0;
  };

  const showError = (text, isNote = false) => {
    for (const node of document.querySelectorAll(".start-error")) {
      node.textContent = text;
      node.classList.toggle("hidden", !text);
      node.classList.toggle("note", isNote);
    }
  };

  const renderButtons = () => {
    const simple = isSimple();
    $("primaryStartBtn").textContent = !linkCode ? "Start a room" : simple ? "Join my friends" : `Join room ${linkCode}`;
    $("secondaryStartBtn").textContent = linkCode ? "Start a new room" : "I have a room code";
    // Someone invited in Simple mode has one thing to do: join
    $("secondaryStartBtn").classList.toggle("hidden", simple && Boolean(linkCode));
    $("startTimeRow").classList.toggle("hidden", simple && Boolean(linkCode));
    $("otherCodeRow").classList.toggle("hidden", simple || !linkCode);
    $("nameTitle").textContent = simple && linkCode ? "You are invited to meet up" : "What's your name?";
    $("shareTick").className = simple ? "switch" : "tick";
  };

  const setLink = (code) => {
    linkCode = code;
    renderButtons();
  };

  /** An invite can be hours old: say so before the user taps Join. */
  const checkInvite = async () => {
    const code = linkCode;
    if (!code || isBusy || $("lobbyScreen").classList.contains("hidden")) return;
    try {
      await onCheck(code);
    } catch (err) {
      if (!err.roomGone || linkCode !== code || isBusy) return; // no internet is not a closed room
      window.history.replaceState({}, "", window.location.pathname);
      setLink(null);
      showError(`Room ${code} is no longer open. Start a new room, or type another code.`, true);
    }
  };

  const nameOrAsk = () => {
    const name = $("displayNameInput").value.trim();
    if (name) return name;
    show("nameView");
    showError("Type your name first.");
    $("displayNameInput").focus();
    return null;
  };

  const run = async (button, busyText, action, code = null) => {
    const name = nameOrAsk();
    if (!name) return;
    showError("");
    const label = button.textContent;
    button.textContent = busyText;
    isBusy = true;
    buttons.forEach((b) => (b.disabled = true));
    try {
      await action({
        name,
        remember: $("rememberTick").checked,
        share: $("shareTick").checked,
        minutes: roomMinutes,
        autoLeaveMinutes: $("startAutoLeave").checked ? leaveMinutes : null,
      });
    } catch (err) {
      // A room that is over is forgotten; any other trouble leaves its button there to try again
      if (err.roomGone) window.history.replaceState({}, "", window.location.pathname);
      if (err.roomGone || code) linkCode = err.roomGone ? null : code;
      showError(err.message || "Something went wrong. Please try again.");
    } finally {
      isBusy = false;
      buttons.forEach((b) => (b.disabled = false));
      button.textContent = label;
      renderButtons();
    }
  };

  const start = (button) => run(button, "Starting…", onStart);
  const join = (button, code) => {
    if (!isValidRoomCode(code)) return showError("That code does not look right. It has 6 letters and numbers.");
    // Auto leave set on the room time page is only for a room I start
    run(button, "Joining…", (options) => onJoin(code, { ...options, autoLeaveMinutes: null }), code);
  };

  const refreshTimes = () => {
    roomPicker.set(roomMinutes);
    leavePicker.set(leaveMinutes);
  };

  const checkDone = () => {
    const waiting = !roomPicker?.minutes || ($("startAutoLeave").checked && !leavePicker?.minutes);
    $("timeDoneBtn").disabled = Boolean(waiting);
  };

  let roomPicker = null;
  let leavePicker = null;
  roomPicker = createTimePicker($("roomTimePicker"), {
    presets: [2, 4, 12].map((h) => ({ label: `${h} hours`, minutes: h * 60 })),
    value: roomMinutes,
    min: 5,
    max: DAY_MINUTES,
    name: "Room time",
    onChange: (minutes, problem) => {
      if (minutes) {
        roomMinutes = minutes;
        setText("roomTime", durationLabel(minutes));
      }
      showTimeHint($("roomTimeHint"), problem, `Closes for everyone at ${clockLabel(Date.now() + roomMinutes * 60_000)}`);
      checkDone();
    },
  });
  leavePicker = createTimePicker($("startAutoLeavePicker"), {
    ...AUTO_LEAVE_TIMES,
    value: leaveMinutes,
    onChange: (minutes, problem) => {
      if (minutes) leaveMinutes = minutes;
      showTimeHint($("startAutoLeaveHint"), problem, `You will leave at ${clockLabel(Date.now() + leaveMinutes * 60_000)}`);
      checkDone();
    },
  });

  $("startAutoLeave").addEventListener("change", (e) => {
    $("startAutoLeaveBox").classList.toggle("hidden", !e.target.checked);
    checkDone();
  });
  $("changeTimeBtn").addEventListener("click", () => {
    refreshTimes(); // the clock moved on since it was last shown
    show("timeView");
  });
  $("timeDoneBtn").addEventListener("click", () => show("nameView"));
  document.querySelectorAll("[data-back]").forEach((b) =>
    b.addEventListener("click", () => {
      showError("");
      refreshTimes(); // drops a typed time that cannot be used
      show("nameView");
    })
  );

  $("primaryStartBtn").addEventListener("click", (e) => (linkCode ? join(e.target, linkCode) : start(e.target)));
  const askCode = () => {
    if (!nameOrAsk()) return;
    showError("");
    show("codeView");
    $("roomCodeInput").focus();
  };
  $("secondaryStartBtn").addEventListener("click", (e) => (linkCode ? start(e.target) : askCode()));
  $("otherCodeBtn").addEventListener("click", askCode);
  document.addEventListener("visibilitychange", () => document.hidden || checkInvite());
  $("joinRoomBtn").addEventListener("click", (e) => join(e.target, $("roomCodeInput").value.trim().toUpperCase()));
  $("displayNameInput").addEventListener("keydown", (e) => e.key === "Enter" && $("primaryStartBtn").click());
  $("roomCodeInput").addEventListener("keydown", (e) => e.key === "Enter" && $("joinRoomBtn").click());

  onModeChange(renderButtons);
  $("displayNameInput").value = savedName();
  $("rememberTick").checked = wantsMemory();
  const invited = (new URLSearchParams(window.location.search).get("room") || "").trim().toUpperCase();
  setLink(isValidRoomCode(invited) ? invited : null);

  return {
    /** The code in the invite link that was opened, or null. */
    get invite() {
      return linkCode;
    },
    checkInvite,
    /** Goes back into a room this device never left. */
    goBack(code, name) {
      $("displayNameInput").value = name;
      setLink(code);
      return run($("primaryStartBtn"), "Going back to your room…", (options) => onJoin(code, { ...options, isBack: true }), code);
    },
    offer: setLink,
    /** Back from a room, with a message if there is something to explain. */
    open(message = "") {
      $("roomCodeInput").value = "";
      setLink(null);
      show("nameView");
      showError(message, true);
      $("lobbyScreen").classList.remove("hidden");
    },
    close: () => $("lobbyScreen").classList.add("hidden"),
  };
}
