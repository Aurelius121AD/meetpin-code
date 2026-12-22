/** Ready-made times plus a custom one in minutes or hours. Used for the room time and for auto leave. */

export function durationLabel(minutes) {
  const total = Math.round(minutes);
  if (total < 60 || (total < 120 && total % 60)) return `${total} minute${total === 1 ? "" : "s"}`;
  const h = Math.floor(total / 60);
  const m = total % 60;
  return `${h} hour${h === 1 ? "" : "s"}${m ? ` ${m} min` : ""}`;
}

/** "4:30 PM", or "4:30 PM tomorrow". */
export function clockLabel(ms) {
  const at = new Date(ms);
  const time = at.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const midnight = new Date();
  midnight.setHours(24, 0, 0, 0);
  return ms >= midnight.getTime() ? `${time} tomorrow` : time;
}

/**
 * Fills `root` with the control. presets: [{ label, minutes }].
 * onChange(minutes, problem): minutes is null while the typed time cannot be used.
 */
export function createTimePicker(root, { presets, value, min, max, name, onChange }) {
  root.innerHTML = `
    <div class="seg" role="group" aria-label="${name}">
      ${presets.map((p) => `<button type="button" data-minutes="${p.minutes}">${p.label}</button>`).join("")}
      <button type="button" data-custom>Custom</button>
    </div>
    <div class="time-custom hidden">
      <input class="time-number" type="text" inputmode="decimal" maxlength="5" autocomplete="off" aria-label="${name}, amount" />
      <div class="seg" role="group" aria-label="Unit">
        <button type="button" data-unit="1">Minutes</button>
        <button type="button" data-unit="60">Hours</button>
      </div>
    </div>`;
  const custom = root.querySelector(".time-custom");
  const input = root.querySelector(".time-number");
  const choices = [...root.querySelectorAll("[data-minutes], [data-custom]")];
  const units = [...root.querySelectorAll("[data-unit]")];
  let unit = 1;
  let isCustom = false;
  let minutes = value;

  const press = (buttons, on) => buttons.forEach((b) => b.setAttribute("aria-pressed", String(b === on)));

  const readCustom = () => {
    const typed = Number(input.value.trim().replace(",", "."));
    const total = Math.round(typed * unit);
    if (!input.value.trim() || !Number.isFinite(typed)) return { problem: "Type a number." };
    if (total < min) return { problem: `Use at least ${durationLabel(min)}.` };
    if (total > max) return { problem: `Use ${durationLabel(max)} or less.` };
    return { total };
  };

  const update = () => {
    let problem = "";
    if (isCustom) {
      const typed = readCustom();
      problem = typed.problem || "";
      minutes = typed.total ?? null;
    }
    input.setAttribute("aria-invalid", String(Boolean(problem)));
    onChange?.(minutes, problem);
  };

  const showUnit = (next) => {
    unit = next;
    press(units, units.find((b) => Number(b.dataset.unit) === unit));
  };

  /** Shows a time, as a ready-made one if it matches. */
  const set = (next, forceCustom = false) => {
    minutes = next;
    const preset = !forceCustom && choices.find((b) => Number(b.dataset.minutes) === next);
    isCustom = !preset;
    press(choices, preset || choices.at(-1));
    custom.classList.toggle("hidden", !isCustom);
    if (isCustom) {
      showUnit(next >= 120 && next % 30 === 0 ? 60 : 1);
      input.value = String(next / unit);
    }
    update();
  };

  choices.forEach((b) =>
    b.addEventListener("click", () => {
      if (!b.dataset.minutes) {
        set(minutes ?? value, true);
        input.focus();
        input.select();
      } else set(Number(b.dataset.minutes));
    })
  );
  units.forEach((b) =>
    b.addEventListener("click", () => {
      const next = Number(b.dataset.unit);
      if (next === unit) return;
      const { total } = readCustom();
      // 90 minutes becomes 1.5 hours; a time that cannot be used keeps its number
      if (total) input.value = String(Math.round((total / next) * 100) / 100);
      showUnit(next);
      update();
    })
  );
  input.addEventListener("input", update);

  set(value);
  return { set, get minutes() { return minutes; } };
}
