import ChatApp from "@/components/chat/ChatApp";
import { Toaster } from "@/components/ui";

export default function Home() {
  return (
    <>
      <ChatApp />
      <Toaster />
    </>
  );
}
