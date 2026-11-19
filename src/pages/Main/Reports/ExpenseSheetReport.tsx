import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useSelector } from 'react-redux';
import {
  Button,
  Container,
  Group,
  Loader,
  Pagination,
  Paper,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Text,
  TextInput,
} from '@mantine/core';
import { DatePickerInput } from '@mantine/dates';
import { selectUser } from '@/redux/slices/AuthSlice';
import { callApi } from '@/api';
import { errorMessage } from '@/api/v2';
import { toast } from '@/lib/toast';
import { EmptyState, PageHeader, StatusBadge } from '@/components/app';
import { CalendarIcon, Download, Eye, FileText, Search } from 'lucide-react';
import dayjs from 'dayjs';
import LazyReportViewer from './LazyReportViewer';
import { canSharePdf, savePdf, sharePdf } from '@/lib/pdfFile';

const PAGE_SIZE = 50;

// Odoo's payment_mode, shown in words.
const PAYMENT_LABELS: Record<string, string> = {
  own_account: 'Reimbursement to Employee',
  company_account: 'Paid by Company',
};
const paymentLabel = (mode?: string | null) =>
  (mode && PAYMENT_LABELS[mode]) || mode || '—';

// Only approved-and-beyond sheets reach here (approve / posted / done).
const STATUS_OPTIONS = [
  { value: '', label: 'All statuses' },
  { value: 'approve', label: 'Approved' },
  { value: 'posted', label: 'Posted' },
  { value: 'done', label: 'Done' },
];

const PAYMENT_OPTIONS = [
  { value: '', label: 'All payment modes' },
  { value: 'own_account', label: 'Reimbursement to Employee' },
  { value: 'company_account', label: 'Paid by Company' },
];

const formatPrice = (amount?: number | null) =>
  amount === null || amount === undefined
    ? '—'
    : `Rs ${Number(amount).toLocaleString('en-PK', {
        maximumFractionDigits: 2,
      })}`;

// A DatePickerInput value → the YYYY-MM-DD the backend expects, or ''.
const dayParam = (value: string | null) => {
  if (!value) return '';
  const d = dayjs(value);
  return d.isValid() ? d.format('YYYY-MM-DD') : '';
};

interface Sheet {
  id: number;
  name: string;
  amount: number | null;
  payment_mode: string | null;
  state: string;
  date: string | null;
}

interface Props {
  title: string;
  code: string;
}

const ExpenseSheetReport = ({ title, code }: Props) => {
  const navigate = useNavigate();
  const user = useSelector(selectUser);
  const companyId = user?.company?.id ?? user?.company_id;

  const [loading, setLoading] = useState(true);
  const [sheets, setSheets] = useState<Sheet[]>([]);
  const [total, setTotal] = useState(0);
  const [pages, setPages] = useState(1);
  const [page, setPage] = useState(1);

  // Filters. `search` is what the user types; `debouncedSearch` is what we send.
  const [status, setStatus] = useState('');
  const [paymentMode, setPaymentMode] = useState('');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [dateFrom, setDateFrom] = useState<string | null>(null);
  const [dateTo, setDateTo] = useState<string | null>(null);

  // The row whose PDF is being generated, and for which button.
  const [busy, setBusy] = useState<{ id: number; action: 'view' | 'download' } | null>(
    null,
  );

  // The report currently open in the viewer.
  const [report, setReport] = useState('');
  const [fileName, setFileName] = useState('');
  const [viewing, setViewing] = useState(false);
  const canShare = canSharePdf();

  // Debounce the search box so typing doesn't hammer the backend.
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search.trim()), 400);
    return () => clearTimeout(t);
  }, [search]);

  // Any filter change resets to the first page (skip the initial mount).
  const mounted = useRef(false);
  useEffect(() => {
    if (!mounted.current) {
      mounted.current = true;
      return;
    }
    setPage(1);
  }, [status, paymentMode, debouncedSearch, dateFrom, dateTo]);

  const fromParam = dayParam(dateFrom);
  const toParam = dayParam(dateTo);

  // Fetch a page whenever the page or any applied filter changes.
  useEffect(() => {
    const params = new URLSearchParams({ page: String(page), limit: String(PAGE_SIZE) });
    if (status) params.set('status', status);
    if (paymentMode) params.set('payment_mode', paymentMode);
    if (debouncedSearch) params.set('search', debouncedSearch);
    if (fromParam) params.set('date_from', fromParam);
    if (toParam) params.set('date_to', toParam);

    setLoading(true);
    callApi(
      'GET',
      `/v2/lookups/expense-sheets?${params.toString()}`,
      {},
      (res) => {
        setSheets(res?.data || []);
        setTotal(res?.total ?? 0);
        setPages(Math.max(1, res?.pages ?? 1));
        setLoading(false);
      },
      () => {
        setSheets([]);
        setTotal(0);
        setPages(1);
        setLoading(false);
        toast.error('Error fetching expense sheets', {
          description: 'Please try again',
        });
      },
    );
  }, [page, status, paymentMode, debouncedSearch, fromParam, toParam]);

  const runReport = (sheet: Sheet, action: 'view' | 'download') => {
    setBusy({ id: sheet.id, action });
    callApi(
      'POST',
      '/v2/reports/generate',
      { code, data: { company_id: companyId, sheet_id: sheet.id } },
      async (res) => {
        const pdfBase64 = `data:application/pdf;base64,${res.data}`;
        const name = `${(sheet.name || 'Expense_Sheet').replace(
          /\s/g,
          '_',
        )}-${dayjs().format('DD_MM_YYYY-HH_mm_ss')}.pdf`;
        if (action === 'download') {
          try {
            const how = await savePdf(pdfBase64, name);
            if (how === 'downloaded') {
              toast.success('Download Complete', {
                description: 'PDF saved to Downloads folder',
              });
            }
          } catch {
            toast.error('Failed to save the PDF file', { description: 'Error' });
          }
        } else {
          setReport(pdfBase64);
          setFileName(name);
          setViewing(true);
        }
        setBusy(null);
      },
      (error) => {
        setBusy(null);
        toast.error(errorMessage(error, 'Failed to generate report'), {
          description: 'Error',
        });
      },
    );
  };

  const downloadOpen = async () => {
    try {
      const how = await savePdf(report, fileName);
      if (how === 'downloaded') {
        toast.success('Download Complete', {
          description: 'PDF saved to Downloads folder',
        });
      }
    } catch {
      toast.error('Failed to save the PDF file', { description: 'Error' });
    }
  };

  const shareOpen = async () => {
    try {
      await sharePdf(report, fileName, title);
    } catch {
      toast.error('Could not share the report', { description: 'Error' });
    }
  };

  // "Showing 1–50 of 214"
  const rangeLabel = useMemo(() => {
    if (!total) return '';
    const start = (page - 1) * PAGE_SIZE + 1;
    const end = Math.min(page * PAGE_SIZE, total);
    return `Showing ${start}–${end} of ${total}`;
  }, [page, total]);

  return (
    <Container size="lg" px={0}>
      <PageHeader
        title={title}
        description="Your approved expense sheets. Use View or Download on any sheet."
        back={() => navigate(-1)}
      />

      <Stack gap="lg">
        {/* ── Filters ── */}
        <Paper withBorder shadow="sm" p="lg">
          <Text size="sm" fw={500} c="dimmed" tt="uppercase" mb="md">
            Filters
          </Text>
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
            <TextInput
              label="Search by name"
              placeholder="Sheet name"
              leftSection={<Search size={16} />}
              value={search}
              onChange={(e) => setSearch(e.currentTarget.value)}
            />
            <Select
              label="Status"
              data={STATUS_OPTIONS}
              value={status}
              onChange={(value) => setStatus(value || '')}
              allowDeselect={false}
            />
            <Select
              label="Payment mode"
              data={PAYMENT_OPTIONS}
              value={paymentMode}
              onChange={(value) => setPaymentMode(value || '')}
              allowDeselect={false}
            />
            <SimpleGrid cols={2} spacing="xs">
              <DatePickerInput
                label="From"
                valueFormat="DD-MM-YYYY"
                placeholder="Any"
                clearable
                leftSection={<CalendarIcon size={16} />}
                value={dateFrom}
                onChange={setDateFrom}
              />
              <DatePickerInput
                label="To"
                valueFormat="DD-MM-YYYY"
                placeholder="Any"
                clearable
                leftSection={<CalendarIcon size={16} />}
                value={dateTo}
                onChange={setDateTo}
              />
            </SimpleGrid>
          </SimpleGrid>
        </Paper>

        {/* ── List ── */}
        <Paper withBorder shadow="sm" p={{ base: 'md', sm: 'lg' }}>
          {loading ? (
            <Group justify="center" h={256}>
              <Loader />
            </Group>
          ) : sheets.length === 0 ? (
            <EmptyState
              icon={<FileText size={32} />}
              title={
                debouncedSearch || status || paymentMode || fromParam || toParam
                  ? 'No sheets match these filters.'
                  : 'No expense sheets found.'
              }
            />
          ) : (
            <Stack gap="md">
              <Table.ScrollContainer minWidth={720}>
                <Table verticalSpacing="sm" highlightOnHover>
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>Name</Table.Th>
                      <Table.Th>Price</Table.Th>
                      <Table.Th>Payment Mode</Table.Th>
                      <Table.Th>Status</Table.Th>
                      <Table.Th>Actions</Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {sheets.map((sheet) => (
                      <Table.Tr key={sheet.id}>
                        <Table.Td>
                          <Text fw={500}>{sheet.name}</Text>
                        </Table.Td>
                        <Table.Td>{formatPrice(sheet.amount)}</Table.Td>
                        <Table.Td>{paymentLabel(sheet.payment_mode)}</Table.Td>
                        <Table.Td>
                          <StatusBadge status={sheet.state} />
                        </Table.Td>
                        <Table.Td>
                          <Group gap="xs" wrap="nowrap">
                            <Button
                              variant="default"
                              size="xs"
                              leftSection={<Eye size={16} />}
                              loading={
                                busy?.id === sheet.id && busy.action === 'view'
                              }
                              disabled={!!busy && busy.id !== sheet.id}
                              onClick={() => runReport(sheet, 'view')}
                            >
                              View
                            </Button>
                            <Button
                              variant="default"
                              size="xs"
                              leftSection={<Download size={16} />}
                              loading={
                                busy?.id === sheet.id && busy.action === 'download'
                              }
                              disabled={!!busy && busy.id !== sheet.id}
                              onClick={() => runReport(sheet, 'download')}
                            >
                              Download
                            </Button>
                          </Group>
                        </Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              </Table.ScrollContainer>

              <Group justify="space-between" wrap="wrap" gap="sm">
                <Text size="sm" c="dimmed">
                  {rangeLabel}
                </Text>
                {pages > 1 && (
                  <Pagination
                    value={page}
                    onChange={setPage}
                    total={pages}
                    size="sm"
                    withEdges
                  />
                )}
              </Group>
            </Stack>
          )}
        </Paper>
      </Stack>

      {report && viewing && (
        <LazyReportViewer
          report={report}
          name={fileName}
          onClose={() => {
            setViewing(false);
            setReport('');
          }}
          onDownload={downloadOpen}
          onShare={canShare ? shareOpen : undefined}
        />
      )}
    </Container>
  );
};

export default ExpenseSheetReport;
