export interface Conversation {
  _id: string;
  farmId: string;
  ownerId: string;
  title: string;
  status: 'active' | 'closed';
  createdAt: string;
  updatedAt: string;
}

export interface Message {
  _id: string;
  conversationId: string;
  farmId: string;
  ownerId: string;
  role: 'user' | 'assistant';
  content: string;
  idempotencyKey: string | null;
  generationStatus: 'pending' | 'completed' | 'failed';
  failureReason?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface UserMessageInput {
  content: string;
  idempotencyKey: string | null;
}

export interface MessageBubbleProps {
  message: Message;
  showAvatar?: boolean;
}

export interface ChatInputProps {
  onSend: (content: string, idempotencyKey: string | null) => void;
  onRetry?: () => void;
  hasFailed?: boolean;
}