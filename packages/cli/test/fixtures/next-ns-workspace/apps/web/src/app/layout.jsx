/* oxlint-disable react/react-in-jsx-scope -- automatic JSX runtime */

/**
 * @param {{ children: import("react").ReactNode }} props - The page.
 * @returns {import("react").ReactElement} The document.
 */
export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
