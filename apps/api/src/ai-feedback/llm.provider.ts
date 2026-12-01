import { ConfigService } from '@nestjs/config';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { ChatOpenAI } from '@langchain/openai';
import { ChatAnthropic } from '@langchain/anthropic';
import { ChatGoogleGenerativeAI } from '@langchain/google-genai';

export type LLMProvider = 'openai' | 'anthropic' | 'gemini';

export interface LLMConfig {
  provider: LLMProvider;
  model: string;
  apiKey: string;
  temperature?: number;
  maxTokens?: number;
}

/**
 * Factory for creating LLM instances based on provider
 * This allows switching between different AI models by changing configuration
 */
export class LLMProviderFactory {
  static create(config: LLMConfig): BaseChatModel {
    const { provider, model, apiKey, temperature = 0.3, maxTokens = 2000 } = config;

    switch (provider) {
      case 'openai':
        return new ChatOpenAI({
          modelName: model,
          openAIApiKey: apiKey,
          temperature,
          maxTokens,
        });

      case 'anthropic':
        return new ChatAnthropic({
          modelName: model,
          anthropicApiKey: apiKey,
          temperature,
          maxTokens,
        });

      case 'gemini':
        return new ChatGoogleGenerativeAI({
          model: model,
          apiKey: apiKey,
          temperature,
          maxOutputTokens: maxTokens,
        });

      default:
        throw new Error(`Unsupported LLM provider: ${provider}`);
    }
  }

  static createFromConfig(configService: ConfigService): BaseChatModel {
    const provider = (configService.get<string>('LLM_PROVIDER') ?? 'anthropic') as LLMProvider;
    const model = configService.get<string>('LLM_MODEL') ?? this.getDefaultModel(provider);
    const apiKey = this.getApiKeyForProvider(configService, provider);

    if (!apiKey) {
      throw new Error(`API key not configured for provider: ${provider}. Set ${this.getEnvVarForProvider(provider)}`);
    }

    return this.create({
      provider,
      model,
      apiKey,
      temperature: Number(configService.get<string>('LLM_TEMPERATURE') ?? '0.3'),
      maxTokens: Number(configService.get<string>('LLM_MAX_TOKENS') ?? '2000'),
    });
  }

  private static getDefaultModel(provider: LLMProvider): string {
    switch (provider) {
      case 'openai':
        return 'gpt-4o';
      case 'anthropic':
        return 'claude-3-5-sonnet-20241022';
      case 'gemini':
        return 'gemini-1.5-pro';
      default:
        return 'claude-3-5-sonnet-20241022';
    }
  }

  private static getApiKeyForProvider(configService: ConfigService, provider: LLMProvider): string {
    switch (provider) {
      case 'openai':
        return configService.get<string>('OPENAI_API_KEY') ?? '';
      case 'anthropic':
        return configService.get<string>('ANTHROPIC_API_KEY') ?? '';
      case 'gemini':
        return configService.get<string>('GEMINI_API_KEY') ?? '';
      default:
        return '';
    }
  }

  private static getEnvVarForProvider(provider: LLMProvider): string {
    switch (provider) {
      case 'openai':
        return 'OPENAI_API_KEY';
      case 'anthropic':
        return 'ANTHROPIC_API_KEY';
      case 'gemini':
        return 'GEMINI_API_KEY';
      default:
        return '';
    }
  }
}