/** Provider-specific runtime settings; never present unwired global knobs as active. */
import React from 'react';
import {Card} from '@arco-design/web-react';
import {useTranslation} from 'react-i18next';
import ExternalImageProviderSettings from './ExternalImageProviderSettings';
import SettingsPageWrapper from './components/SettingsPageWrapper';
import TomnyIdleTimeoutSetting from './components/TomnyIdleTimeoutSetting';
import LocalInferenceSettings from './components/LocalInferenceSettings';
import MediaModelDefaults from './components/media/MediaModelDefaults';

const AiConfigSettings: React.FC=()=>{
 const {t}=useTranslation();
 return <SettingsPageWrapper contentClassName='max-w-960px'>
  <div className='settings-stack'>
      <section id='ai-capabilities' aria-label={t('settings.aiCapabilities.title',{defaultValue:'AI Capabilities'})} className='settings-stack'>
    <Card title={t('settings.aiCapabilities.title',{defaultValue:'AI Capabilities'})} bordered={false} className='settings-flat-section'>
     <MediaModelDefaults/>
    </Card>
    <ExternalImageProviderSettings/>
   </section>
   <Card title={t('settings.aiConfigSettings.inferenceParamsTitle')} bordered={false} className='settings-flat-section'>
    <LocalInferenceSettings/>
   </Card>
   <Card title={t('settings.aiConfigSettings.resilienceTitle')} bordered={false} className='settings-flat-section'>
    <TomnyIdleTimeoutSetting/>
   </Card>
  </div>
 </SettingsPageWrapper>;
};
export default AiConfigSettings;
