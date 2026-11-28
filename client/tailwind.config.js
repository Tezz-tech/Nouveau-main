const c = (name) => `rgb(var(--${name}) / <alpha-value>)`;

/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        navy: {
          950: c('navy-950'),
          900: c('navy-900'),
          800: c('navy-800'),
          700: c('navy-700'),
          500: c('navy-500'),
        },
        gold: {
          700: c('gold-700'),
          600: c('gold-600'),
          500: c('gold-500'),
          400: c('gold-400'),
          300: c('gold-300'),
          200: c('gold-200'),
        },
        'gold-fill': c('gold-fill'),
        'on-gold': c('on-gold'),
        ink: { 100: c('ink-100'), 400: c('ink-400') },
        profit: c('profit'),
        loss: c('loss'),
      },
      fontFamily: {
        display: ['"Source Serif 4 Variable"', 'Georgia', '"Times New Roman"', 'serif'],
        sans: [
          'system-ui',
          '-apple-system',
          '"Segoe UI"',
          'Roboto',
          '"Helvetica Neue"',
          'Arial',
          'sans-serif',
        ],
      },
      spacing: { 18: '4.5rem' }, // keeps to the 8px grid alongside Tailwind's 4px steps
      transitionTimingFunction: { out: 'var(--ease-out)' },
      transitionDuration: {
        fast: 'var(--dur-fast)',
        base: 'var(--dur-base)',
        slow: 'var(--dur-slow)',
      },
    },
  },
  plugins: [],
};
