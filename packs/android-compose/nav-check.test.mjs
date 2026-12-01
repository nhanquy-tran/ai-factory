import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { navCheck, routeMatches } from "./nav-check.mjs";

let root;
const put = (path, text) => {
  const full = join(root, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, text);
};
const SHELL = "app/src/main/java/app/pp/shell/AppShell.kt";

// A PulsePath-shaped app: tabs are an enum in :core:ui, the bottom bar navigates with tab.route, and a workout
// detail route with arguments is reached through a helper that builds the path.
const shell = (graphExtra = "", navExtra = "") => `package app.pp.shell

import app.pp.core.ui.nav.Tab

const val WORKOUT_ROUTE: String = "move/workout/{id}/{startEpochMs}"

fun workoutRoute(id: String, start: Long): String = "move/workout/\${Uri.encode(id)}/$start"

private fun NavHostController.selectTab(tab: Tab) {
    navigate(tab.route) { launchSingleTop = true }
}

@Composable
fun PulsePathNavHost(navController: NavHostController) {
    NavHost(navController = navController, startDestination = Tab.Today.route) {
        composable(Tab.Today.route) { Today() }
        composable(Tab.Move.route) {
            Move { id, start -> navController.navigate(workoutRoute(id, start)) }
        }
        composable(
            WORKOUT_ROUTE,
            arguments = listOf(navArgument("id") { type = NavType.StringType }),
        ) { Workout() }
${graphExtra}
    }
${navExtra}
}
`;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "nav-"));
  put("core/ui/src/main/kotlin/app/pp/core/ui/nav/Scaffold.kt", 'package app.pp.core.ui.nav\n\nenum class Tab(val route: String, val label: String) {\n    Today("today", "Today"),\n    Move("move", "Move"),\n}\n');
  put(SHELL, shell());
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("navCheck", () => {
  it("passes enum tabs reached by the bottom bar, the start destination and a const route with arguments", () => {
    expect(navCheck(root)).toEqual([]);
  });

  it("flags a literal route nothing navigates to, with file and line", () => {
    put(SHELL, shell('        composable("settings") { Settings() }'));
    expect(navCheck(root)).toEqual([`${SHELL}:24: route settings has no navigate(...) call or start destination; users cannot reach it`]);
  });

  it("accepts a literal route reached by a literal navigate call in another module", () => {
    put(SHELL, shell('        composable(route = "settings") { Settings() }'));
    put("feature/today/src/main/kotlin/app/pp/Today.kt", 'fun open(nav: NavController) { nav.navigate("settings") }\n');
    expect(navCheck(root)).toEqual([]);
  });

  it("flags a const route with arguments when the helper that builds it is never navigated to", () => {
    put(SHELL, shell().replace("navController.navigate(workoutRoute(id, start))", "println(workoutRoute(id, start))"));
    expect(navCheck(root)).toEqual([expect.stringMatching(/:20: route move\/workout\/\{id\}\/\{startEpochMs\} has no navigate/)]);
  });

  it("accepts a route with arguments reached by a template literal with the same static prefix", () => {
    put(SHELL, shell().replace("navController.navigate(workoutRoute(id, start))", 'navController.navigate("move/workout/$id/$start")'));
    expect(navCheck(root)).toEqual([]);
  });

  it("does not count a navigate to a longer path as reaching a shorter route", () => {
    put(SHELL, shell('        composable("move/workout") { All() }'));
    expect(navCheck(root)).toEqual([expect.stringMatching(/route move\/workout has no navigate/)]);
  });

  it("flags enum tabs when nothing navigates with a tab's route", () => {
    put(SHELL, shell().replace("navigate(tab.route)", "show(tab.route)"));
    expect(navCheck(root)).toEqual([expect.stringMatching(/:17: route move has no navigate/)]);
  });

  it("does not count a generic route variable of another enum type", () => {
    put(SHELL, shell().replace("navigate(tab.route)", "show(tab.route)").replace("selectTab(tab: Tab)", "selectTab(tab: Tab, other: Sheet)") + "fun x(other: Sheet, nav: NavController) { nav.navigate(other.route) }\n");
    expect(navCheck(root)).toEqual([expect.stringMatching(/route move has no navigate/)]);
  });

  it("accepts the start destination given as a constant", () => {
    put(SHELL, 'const val HOME = "home"\nfun G() { NavHost(nav, startDestination = HOME) { composable(HOME) { } } }\n');
    expect(navCheck(root)).toEqual([]);
  });

  it("accepts sealed-class routes and optional query arguments", () => {
    put(SHELL, [
      'sealed class Screen(val route: String) { object Home : Screen("home"); object List : Screen("list?filter={filter}") }',
      "fun G() { NavHost(nav, startDestination = Screen.Home.route) { composable(Screen.Home.route) { }; composable(Screen.List.route) { } } }",
      'fun go(nav: NavController) = nav.navigate("list")',
    ].join("\n"));
    expect(navCheck(root)).toEqual([]);
  });

  it("accepts an entry point marked with an opt-out comment or declared with deep links", () => {
    put(SHELL, shell([
      '        composable("share") { Share() } // nav-check: entry point (deep link)',
      "        // nav-check: opened from the reminder notification",
      '        composable("reminder") { Reminder() }',
      '        composable("link/{id}", deepLinks = listOf(navDeepLink { uriPattern = "pp://link/{id}" })) { }',
    ].join("\n")));
    expect(navCheck(root)).toEqual([]);
  });

  it("ignores navigate calls in comments and tests", () => {
    put(SHELL, shell('        composable("settings") { Settings() }', '    // navController.navigate("settings")\n    /* navigate("settings") */'));
    put("app/src/test/kotlin/app/pp/NavTest.kt", 'fun t() { nav.navigate("settings") }\n');
    expect(navCheck(root)).toEqual([expect.stringMatching(/route settings has no navigate/)]);
  });

  it("accepts a constant route passed along to a navigate call with a parameter", () => {
    put(SHELL, shell("        composable(SETTINGS) { Settings() }", '    Menu(onOpen = { r -> navController.navigate(r) }, target = SETTINGS)') + 'const val SETTINGS = "settings"\n');
    expect(navCheck(root)).toEqual([]);
  });
});

describe("routeMatches", () => {
  it("matches exact routes, argument prefixes and optional query routes", () => {
    expect(routeMatches("today", "today")).toBe(true);
    expect(routeMatches("today", "today/x")).toBe(false);
    expect(routeMatches("move/workout/{id}", "move/workout/$id")).toBe(true);
    expect(routeMatches("{id}", "anything")).toBe(false);
    expect(routeMatches("list?filter={f}", "list")).toBe(true);
    expect(routeMatches("list?filter={f}", "list?filter=$f")).toBe(true);
    expect(routeMatches("list?filter={f}", "lists")).toBe(false);
  });
});
