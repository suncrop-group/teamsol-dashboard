import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useSelector } from 'react-redux';
import {
  Button,
  Container,
  Group,
  Loader,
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

  // Filters.
  const [status, setStatus] = useState('');
  const [paymentMode, setPaymentMode] = useState('');
  const [search, setSearch] = useState('');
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

  useEffect(() => {
    callApi(
      'GET',
      '/v2/lookups/expense-sheets',
      {},
      (res) => {
        setSheets(res?.data || []);
        setLoading(false);
      },
      () => {
        setSheets([]);
        setLoading(false);
        toast.error('Error fetching expense sheets', {
          description: 'Please try again',
        });
      },
    );
  }, []);

  const filtered = useMemo(() => {
    return sheets.filter((sheet) => {
      if (status) {
        const matches =
          status === 'approve'
            ? String(sheet.state).startsWith('approve')
            : sheet.state === status;
        if (!matches) return false;
      }
      if (paymentMode && sheet.payment_mode !== paymentMode) return false;
      if (
        search &&
        !String(sheet.name || '')
          .toLowerCase()
          .includes(search.trim().toLowerCase())
      ) {
        return false;
      }
      if (sheet.date) {
        const on = dayjs(sheet.date);
        if (dateFrom && on.isBefore(dayjs(dateFrom), 'day')) return false;
        if (dateTo && on.isAfter(dayjs(dateTo), 'day')) return false;
      } else if (dateFrom || dateTo) {
        // A sheet with no date cannot satisfy a date-range filter.
        return false;
      }
      return true;
    });
  }, [sheets, status, paymentMode, search, dateFrom, dateTo]);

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
          ) : filtered.length === 0 ? (
            <EmptyState
              icon={<FileText size={32} />}
              title={
                sheets.length === 0
                  ? 'No expense sheets found.'
                  : 'No sheets match these filters.'
              }
            />
          ) : (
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
                  {filtered.map((sheet) => (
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
