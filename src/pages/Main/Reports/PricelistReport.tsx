import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useSelector } from 'react-redux';
import {
  Button,
  Container,
  Group,
  Loader,
  Paper,
  Stack,
  Table,
  Text,
  TextInput,
} from '@mantine/core';
import { selectUser } from '@/redux/slices/AuthSlice';
import { callApi } from '@/api';
import { errorMessage } from '@/api/v2';
import { toast } from '@/lib/toast';
import { EmptyState, PageHeader, StatusBadge } from '@/components/app';
import { Download, Eye, FileText, Search } from 'lucide-react';
import dayjs from 'dayjs';
import LazyReportViewer from './LazyReportViewer';
import { canSharePdf, savePdf, sharePdf } from '@/lib/pdfFile';

interface Pricelist {
  id: number;
  name: string;
  company_id?: number;
  state?: string;
  currency_name?: string;
}

interface Props {
  title: string;
  code: string;
}

// The TeamSol Pricelist Report: a table of the company's pricelists (scoped by
// the backend to the signed-in user's company) with per-row View/Download that
// generates the pricelist PDF — the same shape as the Employee Expense Sheet
// Report, which lists sheets with per-row actions.
const PricelistReport = ({ title, code }: Props) => {
  const navigate = useNavigate();
  const user = useSelector(selectUser);
  const companyId = user?.company?.id ?? user?.company_id;

  const [loading, setLoading] = useState(true);
  const [pricelists, setPricelists] = useState<Pricelist[]>([]);
  const [search, setSearch] = useState('');

  // The row whose PDF is being generated, and for which button.
  const [busy, setBusy] = useState<{ id: number; action: 'view' | 'download' } | null>(
    null,
  );

  // The report currently open in the viewer.
  const [report, setReport] = useState('');
  const [fileName, setFileName] = useState('');
  const [viewing, setViewing] = useState(false);
  const canShare = canSharePdf();

  // The dropdown's lookup already returns only this company's pricelists.
  useEffect(() => {
    setLoading(true);
    callApi(
      'GET',
      '/v2/lookups/teamsol-pricelists',
      {},
      (res) => {
        setPricelists(Array.isArray(res?.data) ? res.data : []);
        setLoading(false);
      },
      () => {
        setPricelists([]);
        setLoading(false);
        toast.error('Error fetching pricelists', { description: 'Please try again' });
      },
    );
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return pricelists;
    return pricelists.filter((p) => (p.name || '').toLowerCase().includes(q));
  }, [pricelists, search]);

  const runReport = (pricelist: Pricelist, action: 'view' | 'download') => {
    setBusy({ id: pricelist.id, action });
    callApi(
      'POST',
      '/v2/reports/generate',
      { code, data: { company_id: companyId, id: pricelist.id } },
      async (res) => {
        const pdfBase64 = `data:application/pdf;base64,${res.data}`;
        const name = `${(pricelist.name || 'Pricelist').replace(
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
        description="Your company's TeamSol pricelists. Use View or Download on any pricelist."
        back={() => navigate(-1)}
      />

      <Stack gap="lg">
        {/* ── Filter ── */}
        <Paper withBorder shadow="sm" p="lg">
          <Text size="sm" fw={500} c="dimmed" tt="uppercase" mb="md">
            Filters
          </Text>
          <TextInput
            label="Search by name"
            placeholder="Pricelist name"
            leftSection={<Search size={16} />}
            value={search}
            onChange={(e) => setSearch(e.currentTarget.value)}
          />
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
                search
                  ? 'No pricelists match your search.'
                  : 'No pricelists found for your company.'
              }
            />
          ) : (
            <Table.ScrollContainer minWidth={600}>
              <Table verticalSpacing="sm" highlightOnHover>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>Name</Table.Th>
                    <Table.Th>Currency</Table.Th>
                    <Table.Th>Status</Table.Th>
                    <Table.Th>Actions</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {filtered.map((pricelist) => (
                    <Table.Tr key={pricelist.id}>
                      <Table.Td>
                        <Text fw={500}>{pricelist.name}</Text>
                      </Table.Td>
                      <Table.Td>{pricelist.currency_name || '—'}</Table.Td>
                      <Table.Td>
                        {pricelist.state ? (
                          <StatusBadge status={pricelist.state} />
                        ) : (
                          '—'
                        )}
                      </Table.Td>
                      <Table.Td>
                        <Group gap="xs" wrap="nowrap">
                          <Button
                            variant="default"
                            size="xs"
                            leftSection={<Eye size={16} />}
                            loading={
                              busy?.id === pricelist.id && busy.action === 'view'
                            }
                            disabled={!!busy && busy.id !== pricelist.id}
                            onClick={() => runReport(pricelist, 'view')}
                          >
                            View
                          </Button>
                          <Button
                            variant="default"
                            size="xs"
                            leftSection={<Download size={16} />}
                            loading={
                              busy?.id === pricelist.id && busy.action === 'download'
                            }
                            disabled={!!busy && busy.id !== pricelist.id}
                            onClick={() => runReport(pricelist, 'download')}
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

export default PricelistReport;
