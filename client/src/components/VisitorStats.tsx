import { useEffect, useState } from 'react';

interface VisitorStats {
  totalVisits: number;
  visitsToday: number;
}

/**
 * Component to display visitor statistics
 * Shows total visits and visits today
 */
export function VisitorStats() {
  const [stats, setStats] = useState<VisitorStats | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const fetchStats = async () => {
      try {
        const response = await fetch('/api/visits/stats');
        if (response.ok) {
          const data = await response.json();
          setStats(data);
        }
      } catch (error) {
        console.error('Failed to fetch visitor stats:', error);
      } finally {
        setLoading(false);
      }
    };

    fetchStats();
    // Refresh stats every 30 seconds
    const interval = setInterval(fetchStats, 30000);
    
    return () => clearInterval(interval);
  }, []);

  if (loading || !stats) {
    return null; // Don't show anything while loading
  }

  return (
    <p data-no-edit="">
      <span className="font-bold tabular-nums">{stats.totalVisits.toLocaleString()}</span> unique visitors
      {stats.visitsToday > 0 && <span className="tabular-nums"> · {stats.visitsToday} today</span>}
    </p>
  );
}
