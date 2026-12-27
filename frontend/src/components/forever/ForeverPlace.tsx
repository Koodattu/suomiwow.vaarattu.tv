import styles from "./place.module.css";

/** A place on a leaderboard; the first three wear the Forever emblem's shape in gold, silver and bronze. */
export default function ForeverPlace({ place }: { place: number }) {
  return place <= 3 ? <span className={styles.medal} data-place={place}>{place}</span> : <span className={styles.place}>{place}</span>;
}
