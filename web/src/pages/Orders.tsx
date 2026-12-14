import { useEffect, useMemo, useState } from 'react';
import { Download, Filter, ListOrdered, Search, X } from 'lucide-react';
import { ORDER_STATUSES, type DeliveryOrder } from '@qn/shared';
import { useSimStore } from '../store/useSimStore';
import { api, type OrderDetailResponse, type OrdersResponse } from '../lib/api';
import { Badge, Card, EmptyState, KeyValue, Modal, SectionHeader, Spinner } from '../components/ui';
import { downloadCsv, formatDateTime, formatNumber, formatSimTime } from '../lib/format';

const PAGE_SIZE = 25;

export default function Orders() {
  const activeId = useSimStore((s) => s.activeId);
  const notify = useSimStore((s) => s.notify);
  const [status, setStatus] = useState('');
  const [priority, setPriority] = useState('');
  const [zone, setZone] = useState('');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState('createdAt');
  const [dir, setDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<OrdersResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<OrderDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  useEffect(() => {
    setPage(1);
  }, [status, priority, zone, search, sort, dir, activeId]);

  useEffect(() => {
    let live = true;
    const timer = window.setTimeout(() => {
      setLoading(true);
      setError(null);
      api
        .orders({ status, priority, zone, search, sort, dir, page, pageSize: PAGE_SIZE })
        .then((res) => {
          if (live) setData(res);
        })
        .catch((err: unknown) => {
          if (live) setError(err instanceof Error ? err.message : String(err));
        })
        .finally(() => {
          if (live) setLoading(false);
        });
    }, 220);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [status, priority, zone, search, sort, dir, page, activeId]);

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      return;
    }
    let live = true;
    setDetailLoading(true);
    api
      .order(selectedId)
      .then((res) => {
        if (live) setDetail(res);
      })
      .catch((err: unknown) => {
        if (live) notify(err instanceof Error ? err.message : String(err), 'error');
      })
      .finally(() => {
        if (live) setDetailLoading(false);
      });
    return () => {
      live = false;
    };
  }, [selectedId, notify]);

  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const selectedOrder = detail?.order ?? null;

  const statusChips = useMemo(() => {
    const counts = data?.statusCounts ?? {};
    return ORDER_STATUSES.filter((s) => (counts[s] ?? 0) > 0).map((s) => ({ status: s, count: counts[s] }));
  }, [data?.statusCounts]);

  const exportCsv = () => {
    if (!data?.items.length) return;
    downloadCsv(
      `orders-page-${data.page}.csv`,
      data.items.map((o) => ({
        orderId: o.orderId,
        status: o.status,
        priority: o.priority,
        category: o.category,
        pickupZone: o.pickupZone,
        deliveryZone: o.deliveryZone,
        weightKg: o.packageWeightKg,
        assignedDroneId: o.assignedDroneId,
        createdAt: o.createdAt,
        deadline: o.deadline,
        actualDeliveryTime: o.actualDeliveryTime,
      }))
    );
    notify('Current order page exported as CSV.', 'success');
  };

  return (
    <div className="page">
      <SectionHeader
        title="Orders"
        subtitle="Synthetic demand generated deterministically from the scenario seed. Not real customer orders."
        right={
          <div className="header-badges">
            <Badge value={`${data?.total ?? 0} matching`} tone="active" />
            <button type="button" className="btn btn-ghost" onClick={exportCsv} disabled={!data?.items.length}>
              <Download size={15} /> Export page CSV
            </button>
          </div>
        }
      />

      <Card className="filter-card">
        <div className="filter-row">
          <label className="search-field">
            <Search size={15} />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search order ID, zone, drone, category…"
            />
            {search && (
              <button type="button" className="icon-btn" onClick={() => setSearch('')} aria-label="Clear search">
                <X size={14} />
              </button>
            )}
          </label>
          <label className="inline-field">
            <Filter size={14} />
            <span>Priority</span>
            <select value={priority} onChange={(e) => setPriority(e.target.value)}>
              <option value="">All</option>
              <option value="CRITICAL">Critical</option>
              <option value="EXPRESS">Express</option>
              <option value="STANDARD">Standard</option>
            </select>
          </label>
          <label className="inline-field">
            <span>Zone</span>
            <select value={zone} onChange={(e) => setZone(e.target.value)}>
              <option value="">All wards</option>
              {(data?.zones ?? []).map((z) => (
                <option key={z} value={z}>{z}</option>
              ))}
            </select>
          </label>
          <label className="inline-field">
            <span>Sort</span>
            <select value={sort} onChange={(e) => setSort(e.target.value)}>
              <option value="createdAt">Created</option>
              <option value="deadline">Deadline</option>
              <option value="weight">Weight</option>
              <option value="status">Status</option>
              <option value="priority">Priority</option>
              <option value="orderId">Order ID</option>
            </select>
          </label>
          <button type="button" className="btn btn-ghost" onClick={() => setDir((d) => (d === 'asc' ? 'desc' : 'asc'))}>
            {dir === 'asc' ? 'Ascending' : 'Descending'}
          </button>
        </div>
        <div className="chip-row">
          <button type="button" className={`chip ${status === '' ? 'chip-active' : ''}`} onClick={() => setStatus('')}>
            All <span className="chip-count">{data?.total ?? 0}</span>
          </button>
          {statusChips.map((s) => (
            <button
              key={s.status}
              type="button"
              className={`chip ${status === s.status ? 'chip-active' : ''}`}
              onClick={() => setStatus(status === s.status ? '' : s.status)}
            >
              {s.status.replace(/_/g, ' ')} <span className="chip-count">{s.count}</span>
            </button>
          ))}
        </div>
      </Card>

      <Card
        title="Order queue"
        subtitle={data ? `Page ${data.page} of ${totalPages} · ${data.total} matching orders` : 'Loading…'}
        actions={loading ? <Spinner /> : undefined}
      >
        {error ? (
          <EmptyState title="Could not load orders" icon={<ListOrdered size={22} />}>{error}</EmptyState>
        ) : !data?.items.length && !loading ? (
          <EmptyState title="No matching orders" icon={<ListOrdered size={22} />}>Adjust the filters or generate a scenario with more orders.</EmptyState>
        ) : (
          <>
            <div className="table-wrap">
              <table className="clickable-rows">
                <thead>
                  <tr>
                    <th>Order</th>
                    <th>Status</th>
                    <th>Priority</th>
                    <th>Category</th>
                    <th>Route</th>
                    <th>Weight</th>
                    <th>Deadline</th>
                    <th>Drone</th>
                    <th>Delivery</th>
                  </tr>
                </thead>
                <tbody>
                  {data?.items.map((o) => (
                    <tr key={o.orderId} onClick={() => setSelectedId(o.orderId)}>
                      <td className="mono">{o.orderId}</td>
                      <td><Badge value={o.status} /></td>
                      <td><Badge value={o.priority} /></td>
                      <td>{o.category.replace(/_/g, ' ')}</td>
                      <td className="muted">{o.pickupZone} → {o.deliveryZone}</td>
                      <td>{formatNumber(o.packageWeightKg, 2)} kg</td>
                      <td className="mono">{formatDateTime(o.deadline)}</td>
                      <td className="mono">{o.assignedDroneId ?? '—'}</td>
                      <td>{o.deliveryMethod}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="pagination">
              <button type="button" className="btn btn-ghost" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                Previous
              </button>
              <span className="mono">Page {data?.page ?? 1} / {totalPages}</span>
              <button type="button" className="btn btn-ghost" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>
                Next
              </button>
            </div>
          </>
        )}
      </Card>

      <Modal open={Boolean(selectedId)} onClose={() => setSelectedId(null)} title={selectedOrder ? `Order ${selectedOrder.orderId}` : 'Order detail'} wide>
        {detailLoading && !detail ? (
          <Spinner label="Loading order lifecycle…" />
        ) : selectedOrder ? (
          <div className="order-detail">
            <div className="order-detail-grid">
              <div className="kv-list">
                <KeyValue label="Status" value={<Badge value={selectedOrder.status} />} />
                <KeyValue label="Priority" value={<Badge value={selectedOrder.priority} />} />
                <KeyValue label="Category" value={selectedOrder.category.replace(/_/g, ' ')} />
                <KeyValue label="Weight" value={`${formatNumber(selectedOrder.packageWeightKg, 2)} kg`} />
                <KeyValue label="Dimensions" value={`${selectedOrder.packageDimensionsCm.length}×${selectedOrder.packageDimensionsCm.width}×${selectedOrder.packageDimensionsCm.height} cm`} />
                <KeyValue label="Method" value={selectedOrder.deliveryMethod} />
                <KeyValue label="Assigned drone" value={selectedOrder.assignedDroneId ?? '—'} />
                <KeyValue label="Attempts" value={selectedOrder.attempts} />
              </div>
              <div className="kv-list">
                <KeyValue label="Pickup zone" value={selectedOrder.pickupZone} />
                <KeyValue label="Pickup point" value={<span className="mono">{selectedOrder.pickupLat.toFixed(5)}, {selectedOrder.pickupLon.toFixed(5)}</span>} />
                <KeyValue label="Delivery zone" value={selectedOrder.deliveryZone} />
                <KeyValue label="Delivery point" value={<span className="mono">{selectedOrder.deliveryLat.toFixed(5)}, {selectedOrder.deliveryLon.toFixed(5)}</span>} />
                <KeyValue label="Created" value={formatDateTime(selectedOrder.createdAt)} />
                <KeyValue label="Deadline" value={formatDateTime(selectedOrder.deadline)} />
                <KeyValue label="Delivered" value={formatDateTime(selectedOrder.actualDeliveryTime)} />
                <KeyValue label="Failure" value={selectedOrder.failureReason ?? '—'} />
              </div>
            </div>

            {detail?.mission && (
              <div className="detail-block">
                <h4>Mission</h4>
                <div className="kv-list two-col">
                  <KeyValue label="Mission ID" value={<span className="mono">{detail.mission.id}</span>} />
                  <KeyValue label="Drone" value={<span className="mono">{detail.mission.droneId}</span>} />
                  <KeyValue label="Stage" value={<Badge value={detail.mission.stage} />} />
                  <KeyValue label="Risk" value={<Badge value={detail.mission.risk} />} />
                  <KeyValue label="Distance" value={`${formatNumber(detail.mission.distanceM / 1000, 2)} km`} />
                  <KeyValue label="Energy estimate" value={`${formatNumber(detail.mission.energyEstimateWh, 0)} Wh`} />
                  <KeyValue label="Route legal status" value={detail.mission.route?.legalStatus ?? '—'} />
                  <KeyValue label="Waypoints" value={detail.mission.route?.waypoints.length ?? '—'} />
                </div>
                {detail.mission.notes.length > 0 && (
                  <ul className="note-list">
                    {detail.mission.notes.map((n, i) => <li key={i}>{n}</li>)}
                  </ul>
                )}
              </div>
            )}

            <div className="detail-block">
              <h4>Lifecycle history</h4>
              <ol className="timeline">
                {selectedOrder.history.map((h, i) => (
                  <li key={`${h.status}-${i}`}>
                    <span className="timeline-dot" />
                    <div>
                      <div className="timeline-head">
                        <Badge value={h.status} />
                        <span className="mono muted">SIM {formatSimTime(h.simTimeSec)}</span>
                      </div>
                      <p>{h.note}</p>
                      <span className="muted tiny">{formatDateTime(h.at)}</span>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
          </div>
        ) : (
          <EmptyState title="Order not found" />
        )}
      </Modal>
    </div>
  );
}
