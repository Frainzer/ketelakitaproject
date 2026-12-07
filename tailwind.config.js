/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./public/**/*.{html,js}'],
  theme: {
    extend: {
      colors: {
        kk: {
          gold: '#F5B82E',
          brown: '#5C3317',
          orange: '#EA580C',
          cream: '#FFFDF7',
          warm: '#FEF6E4',
        },
      },
    },
  },
  plugins: [],
};
