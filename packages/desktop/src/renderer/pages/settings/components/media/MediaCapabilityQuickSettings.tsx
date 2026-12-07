import React, { useState } from 'react';
import { Button, Popover } from '@arco-design/web-react';
import { SlidersHorizontal } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import MediaModelDefaults from './MediaModelDefaults';

/** Quick access to the same persisted settings; no second settings store. */
export default function MediaCapabilityQuickSettings(): React.JSX.Element {
  const { i18n } = useTranslation();
  const vi = i18n?.language?.startsWith('vi');
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const title = vi ? 'Thiết lập nhanh năng lực AI' : 'Quick AI capability settings';
  return (
    <Popover trigger='click' position='top' popupVisible={open} onVisibleChange={setOpen}
      title={title}
      content={open ? <div className='flex flex-col gap-8px max-w-320px max-h-65vh overflow-auto'>
        <p className='m-0 text-12px text-t-secondary'>
          {vi ? 'Các lựa chọn này hiện là mặc định toàn ứng dụng.' : 'These choices currently apply to the entire app.'}
        </p>
        <MediaModelDefaults compact />
        <Button type='text' size='small' onClick={() => { setOpen(false); navigate('/settings/aiconfig'); }}>
          {vi ? 'Mở cài đặt năng lực AI' : 'Open AI capability settings'}
        </Button>
      </div> : null}>
      <Button type='text' shape='circle' size='small' aria-label={title} aria-expanded={open}
        title={title} icon={<SlidersHorizontal size={16} />} />
    </Popover>
  );
}
