import { Link } from 'react-router-dom'
import { Button } from '../components/ui/Button'
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from '../components/ui/Card'
import { Alert } from '../components/ui/Alert'

export default function ErrorPage() {
  return (
    <div className="min-h-screen bg-[#0f0f13] flex items-center justify-center py-12 px-4">
      <div className="max-w-md w-full">
        <Card>
          <CardHeader>
            <CardTitle className="text-4xl">Something went wrong</CardTitle>
            <CardDescription>We could not load this page.</CardDescription>
          </CardHeader>
          <div className="pt-6">
            <Alert type="error" title="Error">
              Please try again. If the problem continues, contact support.
            </Alert>
            <Button asChild className="w-full mt-4">
              <Link to="/">Go home</Link>
            </Button>
          </div>
        </Card>
      </div>
    </div>
  )
}
