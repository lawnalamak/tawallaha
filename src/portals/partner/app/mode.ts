/** True only in the `--mode simulator` test build. Screens for demo data are left out otherwise. */
export const SIMULATOR = import.meta.env.MODE === 'simulator'
