/** @type {import('tailwindcss').Config} */
export default {
  darkMode: ['class'],
  content: ['./popup.html', './console.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        border: 'hsl(var(--border))',
        input: 'hsl(var(--input))',
        ring: 'hsl(var(--ring))',
        background: 'hsl(var(--background))',
        foreground: 'hsl(var(--foreground))',
        panel: 'hsl(var(--panel))',
        sidebar: 'hsl(var(--sidebar))',
        primary: { DEFAULT: 'hsl(var(--primary))', foreground: 'hsl(var(--primary-foreground))' },
        secondary: { DEFAULT: 'hsl(var(--secondary))', foreground: 'hsl(var(--secondary-foreground))' },
        muted: { DEFAULT: 'hsl(var(--muted))', foreground: 'hsl(var(--muted-foreground))' },
        accent: { DEFAULT: 'hsl(var(--accent))', foreground: 'hsl(var(--accent-foreground))' },
        destructive: { DEFAULT: 'hsl(var(--destructive))', foreground: 'hsl(var(--destructive-foreground))', band: 'hsl(var(--destructive-band))' },
        success: 'hsl(var(--success))',
        warning: 'hsl(var(--warning))',
        cyan: { DEFAULT: 'hsl(var(--cyan))' },
        violet: { DEFAULT: 'hsl(var(--violet))' },
        impersonation: { DEFAULT: 'hsl(var(--impersonation))', band: 'hsl(var(--impersonation-band))' },
      },
      fontFamily: {
        sans: ['"Segoe UI Variable"', '"Segoe UI"', 'Inter', 'system-ui', 'sans-serif'],
        mono: ['"Cascadia Code"', '"JetBrains Mono"', 'Consolas', 'ui-monospace', 'monospace'],
      },
      borderRadius: { xl: '14px', lg: '12px', md: '8px', sm: '6px', DEFAULT: '4px' },
      transitionTimingFunction: { DEFAULT: 'cubic-bezier(0.22, 1, 0.36, 1)' },
      transitionDuration: { DEFAULT: '150ms' },
    },
  },
  plugins: [],
};
