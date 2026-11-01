import {
  NavigationMenu,
  NavigationMenuContent,
  NavigationMenuItem,
  NavigationMenuLink,
  NavigationMenuList,
  NavigationMenuPopup,
  NavigationMenuPositioner,
  NavigationMenuTrigger,
} from "../components/baseui/navigation-menu.tsx";
import { ROUTES } from "../lib/routes.ts";

/**
 * The scopes the editor frame reaches from its title bar.
 *
 * `group` is a column of the route table, not a second list of pages: the
 * route table is the only place a page is named, and this reads it. A route
 * added there appears here without anyone remembering to add it again.
 */
const SCOPES = [
  { id: "workspace", label: "Workspace", group: "Settings" },
  { id: "account", label: "Account", group: "Account" },
] as const;

/**
 * The routes a scope reaches.
 *
 * A filter over the route table, so the menu is a view of the routes rather
 * than a second list of them: a route added there appears in the menu without
 * anyone remembering to add it again.
 */
export const menuItems = (group: (typeof ROUTES)[number]["group"]) =>
  ROUTES.filter((route) => route.group === group);

/**
 * The menu bar in the title bar.
 *
 * Settings used to be reachable only from the settings pages themselves: the
 * sidebar listed them, so a person who wanted to change a setting had to be
 * on a settings page to find it. The frame owns a title bar, and a title bar
 * is where a menu belongs.
 */
export const TitleBarMenu = () => (
  <NavigationMenu>
    <NavigationMenuList>
      {SCOPES.map((scope) => (
        <NavigationMenuItem key={scope.id} value={scope.id}>
          <NavigationMenuTrigger>{scope.label}</NavigationMenuTrigger>
          <NavigationMenuContent>
            <ul className="grid gap-0.5">
              {menuItems(scope.group).map((route) => (
                <li key={route.path}>
                  <NavigationMenuLink render={<a href={route.path} />} closeOnClick>
                    {route.label}
                  </NavigationMenuLink>
                </li>
              ))}
            </ul>
          </NavigationMenuContent>
        </NavigationMenuItem>
      ))}
    </NavigationMenuList>

    <NavigationMenuPositioner>
      <NavigationMenuPopup />
    </NavigationMenuPositioner>
  </NavigationMenu>
);
