/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Geist Variable"', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        mono: ['"Geist Mono Variable"', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
      colors: {
        // Cool, slightly blue greys instead of Tailwind's neutral, so every surface and hairline feels related.
        neutral: {
          50: '#F7F8FC',
          100: '#EEF0F7',
          200: '#E1E5F0',
          300: '#CBD1E1',
          400: '#98A1BB',
          500: '#6B7592',
          600: '#4E5772',
          700: '#373F57',
          800: '#232A40',
          900: '#121729',
          950: '#0B1020',
        },
        ink: '#0B1020',
        canvas: '#F3F4FA',
        brand: {
          50: '#EEF0FF',
          100: '#E0E4FF',
          200: '#C7CDFF',
          300: '#A3ABFF',
          400: '#7C84FF',
          500: '#6366F1',
          600: '#4F46E5',
          700: '#4338CA',
          800: '#3730A3',
        },
        signal: { 400: '#22D3EE', 500: '#06B6D4', 600: '#0891B2' },
      },
      borderRadius: {
        '4xl': '2rem',
      },
      boxShadow: {
        card: '0 1px 2px rgba(11,16,32,0.04), 0 10px 28px -14px rgba(11,16,32,0.14)',
        pop: '0 -10px 40px -12px rgba(11,16,32,0.28)',
        float: '0 8px 24px -8px rgba(11,16,32,0.28)',
        glow: '0 10px 24px -8px rgba(79,70,229,0.55)',
      },
      keyframes: {
        'fade-up': { from: { opacity: 0, transform: 'translateY(8px)' }, to: { opacity: 1, transform: 'none' } },
        'sheet-in': { from: { transform: 'translateY(24px)', opacity: 0 }, to: { transform: 'none', opacity: 1 } },
        ping: { '75%, 100%': { transform: 'scale(2.2)', opacity: 0 } },
        scan: { '0%': { transform: 'translateX(-100%)' }, '100%': { transform: 'translateX(300%)' } },
      },
      animation: {
        'fade-up': 'fade-up 0.35s ease-out both',
        'sheet-in': 'sheet-in 0.3s cubic-bezier(0.22, 1, 0.36, 1) both',
        ping: 'ping 1.6s cubic-bezier(0, 0, 0.2, 1) infinite',
        scan: 'scan 1.4s ease-in-out infinite',
      },
    },
  },
  plugins: [],
}
