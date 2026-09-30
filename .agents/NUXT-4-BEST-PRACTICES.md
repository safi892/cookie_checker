# Nuxt 4 project best practices

Apply these rules to every change in this project. Source guidance:
[Nuxt 4 Best Practices](https://nuxt.com/docs/4.x/guide/best-practices/)

## Accessibility

- Use semantic HTML and a logical heading hierarchy.
- Every interactive control must have an accessible name and a visible keyboard focus state.
- Use real buttons for actions and `NuxtLink` for internal navigation.
- Do not communicate state with color alone; include text, icons, or ARIA labels.
- Keep dialogs, menus, tooltips, tables, and forms keyboard accessible.
- Check responsive behavior, reduced motion, contrast, and screen-reader labels before handoff.

## Nuxt navigation and rendering

- Use `NuxtLink` for internal links so Nuxt can prefetch intelligently.
- Keep pages SSR/hydration-safe. Do not access `window`, `document`, `localStorage`, or browser-only APIs during SSR setup.
- Put browser-only behavior in `.client` plugins or `onMounted`/`import.meta.client` guards.
- Avoid server/client markup differences caused by random values, current time, viewport checks, or browser storage.
- Use `useFetch` or `useAsyncData` for future API data so server results are transferred through the Nuxt payload and are not fetched twice.
- Use route rules intentionally for static, cached, SSR, or client-only areas; document non-default rules.

## Hydration and lazy loading

- Keep initial markup deterministic and render the same structure on server and client.
- Lazy-load large or below-the-fold components with the `Lazy` prefix.
- Use lazy hydration such as `hydrate-on-visible` for non-critical interactive widgets when appropriate.
- Do not lazy-load primary navigation, page headings, or controls required immediately after load.

## Performance

- Prefer small, focused imports over importing whole libraries.
- Use optimized image components and explicit dimensions for images; lazy-load non-critical images.
- Use Nuxt Fonts or self-hosted fonts where possible to avoid external font requests and layout shift.
- Load third-party scripts through Nuxt Scripts or a controlled client-only integration, never directly in a page template.
- Keep analytics pages visual and avoid unnecessary large tables or client-side data transformations.
- Run `npm run build` after meaningful changes and use `npx nuxt analyze`, Nuxt DevTools, and Lighthouse when investigating bundle or Core Web Vitals issues.
- Avoid unnecessary watchers, global event listeners, and long-lived timers; always clean them up.

## Plugins

- Add a plugin only for app-wide integration or lifecycle behavior.
- Name browser-only plugins with `.client` and server-only plugins with `.server`.
- Keep plugins small, explicit, and independently testable.
- Do not put page-specific state or business logic in a global plugin.
- For third-party libraries, initialize only after the app is ready and provide a cleanup path.
- Document what each plugin injects and why it cannot be a composable or component.

## Devcontainers and local development

- Keep development environment setup reproducible with a project devcontainer when one is introduced.
- Pin or constrain Node and package-manager versions; document the expected versions.
- Do not copy host `node_modules`, build output, `.env`, or secrets into a container image.
- Use a non-root development user where possible and expose only the Nuxt development port.
- Keep container-specific configuration separate from application runtime configuration.
- Verify `npm install`, `npm run dev`, and `npm run build` inside the devcontainer before relying on it.

## Project-specific rules

- The current bookkeeping prototype uses static demo data. Do not add Laravel/API calls until the API phase is explicitly started.
- Keep the existing Ledgerly shell, Lucide icons, Lenis scrolling, Manrope font, shared Select/DatePicker/Toast/Tooltip components, and static detail-page UX consistent.
- Prefer reusable components and route-specific data over duplicating complete page templates.
