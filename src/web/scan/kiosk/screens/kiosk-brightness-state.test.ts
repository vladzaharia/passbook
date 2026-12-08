import { describe, expect, it } from "vitest";
import type { KioskView } from "../../../../shared/contracts/scan-kiosk.ts";
import {
	CONFIG,
	fresh,
	seeDesk,
	T0,
	welcome,
} from "../fixtures.test-support.ts";
import type { KioskState } from "../types.ts";
import {
	brightnessStateOf,
	kioskBrightnessTarget,
} from "./kiosk-brightness-state.ts";

const view = (v: KioskView, base: KioskState = fresh()): KioskState =>
	({ ...base, screen: { s: "view", via: "pass", view: v } }) as KioskState;
const withScreen = (s: string): KioskState =>
	({ ...fresh(), screen: { s } }) as unknown as KioskState;

describe("kiosk brightness state", () => {
	it("maps the screens onto the G15 states", () => {
		expect(brightnessStateOf(fresh(), false)).toBe("ready");
		expect(brightnessStateOf(fresh(), true)).toBe("idle");
		expect(brightnessStateOf(withScreen("opened"), false)).toBe("verdict");
		expect(brightnessStateOf(view(welcome), false)).toBe("verdict");
		expect(brightnessStateOf(view(seeDesk), false)).toBe("verdict");
		expect(brightnessStateOf(withScreen("lookup"), true)).toBe("active");
		expect(brightnessStateOf(withScreen("staff"), true)).toBe("active");
		expect(brightnessStateOf({ ...fresh(), halt: "paused" }, false)).toBe(
			"paused",
		);
		expect(brightnessStateOf({ ...fresh(), halt: "closed" }, false)).toBe(
			"idle",
		);
		expect(brightnessStateOf({ ...fresh(), halt: "suspended" }, false)).toBe(
			"idle",
		);
		expect(
			brightnessStateOf(view({ screen: "paused" } as KioskView), false),
		).toBe("paused");
	});

	it("reads offline on the desk screen only when there is no roster", () => {
		const offline = {
			...fresh(),
			net: { online: false, since: T0 - 60_000 },
			now: T0,
		};
		expect(
			brightnessStateOf(
				{ ...offline, rosterQualifies: false } as KioskState,
				false,
			),
		).toBe("offline");
		expect(
			brightnessStateOf(
				{ ...offline, rosterQualifies: true } as KioskState,
				false,
			),
		).toBe("ready");
	});

	it("returns null until the config is in", () => {
		expect(
			kioskBrightnessTarget({ ...fresh(), config: null } as never, false, {}),
		).toBeNull();
	});

	it("asks for the defaults: a verdict full, ready 0.8, idle 0.35", () => {
		expect(kioskBrightnessTarget(withScreen("opened"), false, {})?.level).toBe(
			1,
		);
		expect(kioskBrightnessTarget(fresh(), false, {})?.level).toBe(0.8);
		expect(kioskBrightnessTarget(fresh(), true, {})?.level).toBe(0.35);
	});

	it("follows the admin setting and the power cap", () => {
		const config = {
			...CONFIG,
			brightness: { mode: "fixed", fixed: 90 },
		} as const;
		expect(kioskBrightnessTarget(fresh(config), false, {})?.level).toBe(0.9);
		expect(
			kioskBrightnessTarget(fresh(config), false, { thermalState: "slow" })
				?.level,
		).toBe(0.6);
		const system = { ...CONFIG, brightness: { mode: "system" } } as const;
		expect(kioskBrightnessTarget(fresh(system), false, {})?.level).toBeNull();
	});

	it("sleeps after the staffed hours when no sleep hours are set, and not while open", () => {
		const closed = { ...CONFIG, staffedHours: {} } as never;
		expect(kioskBrightnessTarget(fresh(closed), true, {})).toMatchObject({
			level: 0.05,
			state: "sleep",
		});
		expect(kioskBrightnessTarget(fresh(closed), false, {})?.state).toBe(
			"ready",
		);
		const alwaysOpen = { ...CONFIG, staffedHours: null, hours: null };
		expect(kioskBrightnessTarget(fresh(alwaysOpen), true, {})?.state).toBe(
			"idle",
		);
	});

	it("leaves sleep to the admin windows once any are set", () => {
		const windows = {
			...CONFIG,
			staffedHours: {},
			brightness: { sleep: [{ days: [1], from: "01:00", to: "02:00" }] },
		} as never;
		expect(kioskBrightnessTarget(fresh(windows), true, {})?.state).toBe("idle");
	});
});
