/** The page's heading for screen readers. The Forever top bar shows the current section, search and suggestions. */
export default function ForeverHeader({ title }: { title: string }) {
  return <h1 className="sr-only">{title}</h1>;
}
