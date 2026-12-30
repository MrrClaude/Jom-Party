import { Link } from 'react-router-dom'
import { Button } from '../components/ui/Button'
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from '../components/ui/Card'

export default function NotFound() {
  return (
    <div className="min-h-screen bg-[#0f0f13] flex items-center justify-center py-12 px-4">
      <div className="max-w-md w-full">
        <Card>
          <CardHeader>
            <CardTitle className="text-4xl">404</CardTitle>
            <CardDescription>Page not found.</CardDescription>
          </CardHeader>
          <div className="pt-6">
            <Button asChild className="w-full">
              <Link to="/">Go home</Link>
            </Button>
          </div>
        </Card>
      </div>
    </div>
  )
}
